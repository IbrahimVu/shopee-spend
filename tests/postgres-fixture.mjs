import postgres from "postgres";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import app from "../server/worker/router.js";
import { createPostgresDB, PG_TYPES } from "../server/adapters/postgres.js";
import { normalizeEdgeRequest } from "../server/edge-request.js";
export async function testApi({
  setupHash,
  origin = "https://postgres.test",
} = {}) {
  const dsn = process.env.TEST_DATABASE_URL;
  if (!dsn || !["127.0.0.1", "localhost"].includes(new URL(dsn).hostname))
    throw new Error(
      "TEST_DATABASE_URL must name an isolated local Postgres server",
    );
  const root = postgres(dsn, { max: 1, types: PG_TYPES });
  await root.begin(async (client) => {
    await client.unsafe("SELECT pg_advisory_xact_lock(782394121)");
    for (const name of ["anon", "authenticated", "service_role"])
      await client.unsafe(
        `DO $$ BEGIN CREATE ROLE ${name} ${name === "service_role" ? "BYPASSRLS" : ""}; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
  });
  const name = "shopee_test_" + randomUUID().replaceAll("-", "");
  await root.unsafe("CREATE DATABASE " + name);
  const url = new URL(dsn);
  url.pathname = "/" + name;
  const sql = postgres(url.href, { max: 5, types: PG_TYPES });
  await sql.unsafe(
    "CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean)",
  );
  await sql.unsafe(
    await readFile(
      "supabase/migrations/202612110001_shopee_private.sql",
      "utf8",
    ),
  );
  const objects = new Map();
  const env = {
    DB: createPostgresDB(sql),
    SITE_ORIGIN: origin,
    SETUP_TOKEN_HASH: setupHash,
    BUCKET: {
      async get(k) {
        const v = objects.get(k);
        return v === undefined
          ? null
          : {
              async text() {
                return v;
              },
            };
      },
      async put(k, v) {
        objects.set(k, v);
      },
      async delete(k) {
        objects.delete(k);
      },
    },
  };
  return {
    sql,
    env,
    objects,
    getD1Database: async () => env.DB,
    async dispatchFetch(url, init) {
      const tasks = [];
      const response = await app.fetch(
        normalizeEdgeRequest(new Request(url, init)),
        env,
        { waitUntil: (p) => tasks.push(p) },
      );
      await Promise.allSettled(tasks);
      return response;
    },
    async dispose() {
      await sql.end();
      await root.unsafe("DROP DATABASE " + name + " WITH (FORCE)");
      await root.end();
    },
  };
}
