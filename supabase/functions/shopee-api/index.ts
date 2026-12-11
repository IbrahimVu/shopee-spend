import postgres from "npm:postgres@3.4.7";
import app from "../../../server/worker/router.js";
import {
  createPostgresDB,
  PG_TYPES,
} from "../../../server/adapters/postgres.js";
import { createPrivateBucket } from "../../../server/adapters/storage.js";
import { normalizeEdgeRequest } from "../../../server/edge-request.js";
const url = Deno.env.get("SUPABASE_URL");
const databaseUrl = Deno.env.get("SUPABASE_DB_URL");
const key =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"))[0];
const sql = databaseUrl
  ? postgres(databaseUrl, {
      prepare: false,
      max: 1,
      ssl: "require",
      connect_timeout: 10,
      idle_timeout: 20,
      types: PG_TYPES,
    })
  : null;
const env =
  sql && url && key
    ? {
        DB: createPostgresDB(sql),
        BUCKET: createPrivateBucket({ url, key }),
        SITE_ORIGIN: new URL(url).origin,
      }
    : null;
Deno.serve(async (request) => {
  if (!env)
    return new Response(
      JSON.stringify({ error: "API chưa được cấu hình đầy đủ." }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      },
    );
  const tasks = [];
  const ctx = {
    waitUntil(promise) {
      if (globalThis.EdgeRuntime?.waitUntil)
        globalThis.EdgeRuntime.waitUntil(promise);
      else tasks.push(promise);
    },
  };
  try {
    const response = await app.fetch(normalizeEdgeRequest(request), env, ctx);
    if (tasks.length) await Promise.allSettled(tasks);
    return response;
  } catch {
    return new Response(
      JSON.stringify({ error: "Dịch vụ chưa sẵn sàng. Vui lòng thử lại." }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      },
    );
  }
});
