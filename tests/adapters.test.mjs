import test from "node:test";
import assert from "node:assert/strict";
import { createPrivateBucket } from "../server/adapters/storage.js";
import { normalizeEdgeRequest } from "../server/edge-request.js";
import { testApi } from "./postgres-fixture.mjs";

test("private tables cannot be read by public application roles", async () => {
  const api = await testApi();
  try {
    for (const role of ["anon", "authenticated"]) {
      const [privilege] = await api.sql.unsafe(
        "SELECT has_schema_privilege($1,'shopee_private','USAGE') AS allowed",
        [role],
      );
      assert.equal(privilege.allowed, false);
    }
    const tables = await api.sql.unsafe(
      "SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='shopee_private' AND c.relkind='r'",
    );
    assert.equal(tables.length, 11);
    assert.ok(tables.every((row) => row.relrowsecurity));
    const [bucket] = await api.sql.unsafe(
      "SELECT public FROM storage.buckets WHERE id='shopee-spend-private'",
    );
    assert.equal(bucket.public, false);
  } finally {
    await api.dispose();
  }
});

test("private storage retains raw snapshot bytes and refuses failed writes", async () => {
  const calls = [];
  const bucket = createPrivateBucket({
    url: "https://project.supabase.co",
    key: "server-test-key",
    request: async (url, options) => {
      calls.push({ url, options });
      return new Response('{"paid":12345}', { status: 200 });
    },
  });
  const path = "snapshots/42/id.json";
  assert.equal(await (await bucket.get(path)).text(), '{"paid":12345}');
  await bucket.put(path, '{"paid":12345}');
  assert.equal(calls[1].options.body, '{"paid":12345}');
  assert.equal(calls[1].options.headers["x-upsert"], "false");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.headers.apikey, "server-test-key");
  assert.equal(calls[0].url, "https://project.supabase.co/storage/v1/object/shopee-spend-private/" + path);
  for (const operation of ["get", "put", "delete"]) {
    await assert.rejects(() => bucket[operation]("../secrets", "{}"));
  }
  const denied = createPrivateBucket({
    url: "https://project.supabase.co",
    key: "test",
    request: async () => new Response("denied", { status: 403 }),
  });
  await assert.rejects(() => denied.put(path, "{}"), /write failed/);
  await assert.rejects(() => denied.get(path), /read failed/);
});

test("Edge prefix normalization preserves POST body and account query", async () => {
  const normalized = normalizeEdgeRequest(new Request(
    "https://project.supabase.co/functions/v1/shopee-api/api/upload?accountId=42",
    { method: "POST", body: '{"expectedRevision":7}', headers: { "Content-Type": "application/json" } },
  ));
  assert.equal(new URL(normalized.url).pathname, "/api/upload");
  assert.equal(new URL(normalized.url).searchParams.get("accountId"), "42");
  assert.equal(await normalized.text(), '{"expectedRevision":7}');
});
