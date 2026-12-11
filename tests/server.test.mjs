import test from "node:test";
import assert from "node:assert/strict";
import { testApi } from "./postgres-fixture.mjs";
import { readFile, readdir } from "node:fs/promises";
import { hash } from "../server/worker/auth.js";
const origin = "https://family.test";
const setupToken = "t".repeat(43),
  ownerPassword = "owner-local-test-12345",
  viewerPassword = "viewer-local-test-98765";
const sample = {
  version: 1,
  source: "shopee.vn",
  accountId: "42",
  syncedAt: Date.parse("2026-12-10T00:00:00Z"),
  coverage: { complete: true, pages: 1, skipped: 0 },
  orders: [
    {
      id: "10001",
      code: "VN10001",
      shop: "Shop thử",
      title: "Mua hàng thử",
      status: "completed",
      method: "card",
      createdAt: Date.parse("2026-12-01T00:00:00Z"),
      paidAt: Date.parse("2026-12-02T00:00:00Z"),
      paid: 150000,
      refunded: null,
      currency: "VND",
      issues: [],
    },
  ],
};
let mf, ownerCookie, viewerCookie, uploadKey;
function cookie(response) {
  return response.headers.get("set-cookie")?.split(";")[0];
}
async function request(
  path,
  { method = "GET", body, session, token, customOrigin = origin } = {},
) {
  const headers = { Origin: customOrigin };
  if (session) headers.Cookie = session;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return mf.dispatchFetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
test.before(async () => {
  mf = await testApi({ setupHash: await hash(setupToken), origin });
});
test.after(async () => {
  await mf?.dispose();
});
test("anonymous visitors get a login screen and cannot read financial data or admin routes", async () => {
  let response = await request("/");
  assert.equal(response.status, 404);
  response = await request("/api/snapshot");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await request("/dashboard.html")).status, 404);
  assert.equal((await request("/api/admin")).status, 401);
});
test("setup requires the one-time capability and validates passwords", async () => {
  assert.equal(
    (
      await request("/api/setup", {
        method: "POST",
        body: { setupToken: "x".repeat(43), ownerPassword, viewerPassword },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/setup", {
        method: "POST",
        body: { setupToken, ownerPassword: "short", viewerPassword },
      })
    ).status,
    400,
  );
  const response = await request("/api/setup", {
    method: "POST",
    body: { setupToken, ownerPassword, viewerPassword },
  });
  assert.equal(response.status, 200);
  ownerCookie = cookie(response);
  assert.ok(
    response.headers
      .get("set-cookie")
      .includes("HttpOnly; Secure; SameSite=Lax"),
  );
  assert.equal(
    (
      await request("/api/setup", {
        method: "POST",
        body: { setupToken, ownerPassword, viewerPassword },
      })
    ).status,
    409,
  );
});
test("viewer can read but cannot administer or update; CSRF origin is checked", async () => {
  const response = await request("/api/login", {
    method: "POST",
    body: { password: viewerPassword, role: "viewer" },
  });
  assert.equal(response.status, 200);
  viewerCookie = cookie(response);
  assert.equal(
    (await request("/api/snapshot", { session: viewerCookie })).status,
    200,
  );
  assert.equal(
    (await request("/api/admin/key", { method: "POST", session: viewerCookie }))
      .status,
    403,
  );
  assert.equal(
    (
      await request("/api/upload", {
        method: "POST",
        session: viewerCookie,
        body: { snapshot: sample, expectedRevision: 0 },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/api/admin/key", {
        method: "POST",
        session: ownerCookie,
        customOrigin: "https://evil.test",
      })
    ).status,
    403,
  );
});
test("owner generates a separate update key and upload uses validated normalized data", async () => {
  let response = await request("/api/admin/key", {
    method: "POST",
    session: ownerCookie,
  });
  assert.equal(response.status, 200);
  uploadKey = (await response.json()).key;
  assert.equal(
    (await request("/api/snapshot", { token: uploadKey })).status,
    401,
  );
  response = await request("/api/upload/status", { token: uploadKey });
  assert.equal((await response.json()).revision, 0);
  const withSecret = structuredClone(sample);
  withSecret.cookie = "DO NOT STORE";
  withSecret.orders[0].address = "DO NOT STORE";
  response = await request("/api/upload", {
    method: "POST",
    token: uploadKey,
    body: { snapshot: withSecret, expectedRevision: 0 },
    customOrigin: "chrome-extension://" + "a".repeat(32),
  });
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    "chrome-extension://" + "a".repeat(32),
  );
  assert.equal((await response.json()).revision, 1);
  const data = await (
    await request("/api/snapshot", { session: viewerCookie })
  ).json();
  assert.equal(data.snapshot.orders[0].paid, 150000);
  assert.equal("cookie" in data.snapshot, false);
  assert.equal("address" in data.snapshot.orders[0], false);
  assert.ok(data.uploadedAt > 0);
});
test("duplicate, stale, conflicting and different-account uploads preserve the current snapshot", async () => {
  let response = await request("/api/upload", {
    method: "POST",
    token: uploadKey,
    body: { snapshot: sample, expectedRevision: 1 },
  });
  assert.equal((await response.json()).unchanged, true);
  response = await request("/api/upload", {
    method: "POST",
    token: uploadKey,
    body: { snapshot: sample, expectedRevision: 0 },
  });
  assert.equal(response.status, 409);
  const older = structuredClone(sample);
  older.syncedAt -= 1000;
  assert.equal(
    (
      await request("/api/upload", {
        method: "POST",
        token: uploadKey,
        body: { snapshot: older, expectedRevision: 1 },
      })
    ).status,
    409,
  );
  const other = structuredClone(sample);
  other.accountId = "99";
  assert.equal(
    (
      await request("/api/upload", {
        method: "POST",
        token: uploadKey,
        body: { snapshot: other, expectedRevision: 1 },
      })
    ).status,
    403,
  );
  const bad = structuredClone(sample);
  bad.orders[0].paid = -1;
  assert.equal(
    (
      await request("/api/upload", {
        method: "POST",
        token: uploadKey,
        body: { snapshot: bad, expectedRevision: 1 },
      })
    ).status,
    400,
  );
  assert.equal(
    (await (await request("/api/snapshot", { session: viewerCookie })).json())
      .revision,
    1,
  );
});
test("rotating the update key revokes the old one and does not expose a stored raw key", async () => {
  const response = await request("/api/admin/key", {
    method: "POST",
    session: ownerCookie,
  });
  const next = (await response.json()).key;
  assert.notEqual(next, uploadKey);
  assert.equal(
    (await request("/api/upload/status", { token: uploadKey })).status,
    401,
  );
  assert.equal(
    (await request("/api/upload/status", { token: next })).status,
    200,
  );
  uploadKey = next;
  const db = await mf.getD1Database("DB");
  const row = await db.prepare("SELECT * FROM household").first();
  assert.ok(!JSON.stringify(row).includes(uploadKey));
  assert.ok(!JSON.stringify(row).includes(ownerPassword));
});
test("changing viewer password revokes viewer sessions while retaining owner access", async () => {
  const response = await request("/api/admin/password", {
    method: "POST",
    session: ownerCookie,
    body: { password: "new-family-password-123" },
  });
  assert.equal(response.status, 200);
  assert.equal(
    (await request("/api/snapshot", { session: viewerCookie })).status,
    401,
  );
  assert.equal(
    (await request("/api/admin", { session: ownerCookie })).status,
    200,
  );
  assert.equal(
    (
      await request("/api/login", {
        method: "POST",
        body: { password: viewerPassword, role: "viewer" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/api/login", {
        method: "POST",
        body: { password: "new-family-password-123", role: "viewer" },
      })
    ).status,
    200,
  );
});
test("parallel uploads cannot both replace the same revision", async () => {
  const first = structuredClone(sample),
    second = structuredClone(sample);
  first.syncedAt += 1000;
  second.syncedAt += 2000;
  first.orders[0].paid = 160000;
  second.orders[0].paid = 170000;
  const responses = await Promise.all(
    [first, second].map((snapshot) =>
      request("/api/upload", {
        method: "POST",
        token: uploadKey,
        body: { snapshot, expectedRevision: 1 },
      }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const current = await (
    await request("/api/snapshot", { session: ownerCookie })
  ).json();
  assert.equal(current.revision, 2);
  assert.ok([160000, 170000].includes(current.snapshot.orders[0].paid));
});
test("owner can clear the snapshot before switching Shopee accounts", async () => {
  assert.equal(
    (
      await request("/api/admin/snapshot", {
        method: "DELETE",
        session: ownerCookie,
      })
    ).status,
    200,
  );
  const data = await (
    await request("/api/snapshot", { session: ownerCookie })
  ).json();
  assert.equal(data.snapshot, null);
  assert.equal(data.revision, 3);
});
test("repeated bad passwords are throttled and cross-site login is rejected", async () => {
  assert.equal(
    (
      await request("/api/login", {
        method: "POST",
        body: { password: ownerPassword, role: "owner" },
        customOrigin: "https://evil.test",
      })
    ).status,
    403,
  );
  let last;
  for (let i = 0; i < 13; i++)
    last = await request("/api/login", {
      method: "POST",
      body: { password: "bad", role: "owner" },
    });
  assert.equal(last.status, 429);
});
