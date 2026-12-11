import test from "node:test";
import assert from "node:assert/strict";
import { testApi } from "./postgres-fixture.mjs";
import { readFile, readdir } from "node:fs/promises";
import { hash } from "../server/worker/auth.js";
const apiOrigin = "https://pages-api.test",
  pages = "https://ibrahimvu.github.io",
  setupToken = "p".repeat(43),
  password = "pages-owner-test-password";
let mf,
  db,
  ownerCookie,
  ownerToken,
  memberToken,
  familyToken,
  memberId,
  uploadKey,
  before;
const cookie = (r) => r.headers.get("set-cookie")?.split(";")[0];
async function request(
  path,
  {
    method = "GET",
    body,
    origin = pages,
    token,
    cookie: session,
    headers = {},
  } = {},
) {
  const h = { Origin: origin, ...headers };
  if (token) h.Authorization = "Bearer " + token;
  if (session) h.Cookie = session;
  if (body !== undefined) h["Content-Type"] = "application/json";
  return mf.dispatchFetch(apiOrigin + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function login(username, pwd = password) {
  const r = await request("/api/login", {
    method: "POST",
    body: { username, password: pwd },
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("set-cookie"), null);
  const b = await r.json();
  assert.match(b.sessionToken, /^[A-Za-z0-9_-]{43}$/);
  return b.sessionToken;
}
test.before(async () => {
  mf = await testApi({ setupHash: await hash(setupToken), origin: apiOrigin });
  db = await mf.getD1Database("DB");
  const setup = await request("/api/setup", {
    origin: apiOrigin,
    method: "POST",
    body: { setupToken, ownerPassword: password },
  });
  assert.equal(setup.status, 200);
  ownerCookie = cookie(setup);
  const admin = (path, body) =>
    request(path, {
      origin: apiOrigin,
      cookie: ownerCookie,
      method: "POST",
      body,
    });
  for (const id of ["42", "43"])
    assert.equal(
      (await admin("/api/admin/accounts", { id, label: "Shopee " + id }))
        .status,
      201,
    );
  let r = await admin("/api/admin/users", {
    username: "member",
    name: "Member",
    password: "pages-member-password",
    role: "member",
    accountIds: ["42"],
  });
  assert.equal(r.status, 201);
  memberId = (await r.json()).id;
  assert.equal(
    (
      await admin("/api/admin/users", {
        username: "family",
        name: "Family",
        password: "pages-family-password",
        role: "family",
        accountIds: [],
      })
    ).status,
    201,
  );
  r = await admin("/api/admin/keys", {
    label: "Existing collector",
    allAccounts: true,
    accountIds: [],
  });
  assert.equal(r.status, 201);
  uploadKey = (await r.json()).key;
  for (const [id, amount] of [
    ["42", 150000],
    ["43", 300000],
  ]) {
    const snap = {
      version: 1,
      source: "shopee.vn",
      accountId: id,
      syncedAt: Date.parse("2026-12-10T00:00:00Z"),
      coverage: { complete: true, pages: 1, skipped: 0 },
      orders: [
        {
          id: "10001",
          code: "VN10001",
          shop: "Synthetic shop",
          title: "Test",
          status: "completed",
          method: "card",
          createdAt: Date.parse("2026-12-01T00:00:00Z"),
          paidAt: Date.parse("2026-12-02T00:00:00Z"),
          paid: amount,
          refunded: null,
          currency: "VND",
          issues: [],
        },
      ],
    };
    r = await request("/api/upload", {
      origin: "chrome-extension://" + "a".repeat(32),
      method: "POST",
      token: uploadKey,
      body: { snapshot: snap, expectedRevision: 0 },
    });
    assert.equal(r.status, 200);
  }
  before = await db
    .prepare(
      "SELECT id,revision,current_key,content_hash FROM shopee_accounts ORDER BY id",
    )
    .all()
    .then((r) => r.results);
});
test.after(async () => {
  await mf?.dispose();
});
test("Pages CORS is exact, grants no cookie credentials and rejects other origins", async () => {
  let r = await request("/api/report", {
    method: "OPTIONS",
    headers: {
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), pages);
  assert.equal(r.headers.get("access-control-allow-credentials"), null);
  r = await request("/api/report", {
    method: "OPTIONS",
    origin: "https://evil.example",
  });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
  r = await request("/api/report", { cookie: ownerCookie });
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("access-control-allow-origin"), pages);
  assert.equal(
    (
      await request("/api/setup", {
        method: "POST",
        body: { setupToken, ownerPassword: password },
      })
    ).status,
    403,
  );
});
test("Pages login uses existing passwords and hashed sessions without changing stored snapshots", async () => {
  assert.equal(
    (
      await request("/api/login", {
        method: "POST",
        body: { username: "admin", password: "wrong-password" },
      })
    ).status,
    401,
  );
  ownerToken = await login("admin");
  memberToken = await login("member", "pages-member-password");
  familyToken = await login("family", "pages-family-password");
  const row = await db
    .prepare("SELECT role,expires_at FROM sessions WHERE token_hash=?")
    .bind(await hash(ownerToken))
    .first();
  assert.equal(row.role, "owner");
  assert.ok(row.expires_at > Date.now());
  assert.deepEqual(
    await db
      .prepare(
        "SELECT id,revision,current_key,content_hash FROM shopee_accounts ORDER BY id",
      )
      .all()
      .then((r) => r.results),
    before,
  );
  assert.equal(
    (await request("/api/me", { origin: apiOrigin, cookie: ownerCookie }))
      .status,
    200,
  );
});
test("member bearer access keeps account restrictions and cannot administer or use update keys as login", async () => {
  const r = await request("/api/report", { token: memberToken });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.deepEqual(
    b.orders.map((o) => o.accountId),
    ["42"],
  );
  assert.equal(b.orders[0].paid, 150000);
  assert.equal(
    (await request("/api/report?accountIds=43", { token: memberToken })).status,
    403,
  );
  assert.equal(
    (await request("/api/admin/accounts", { token: memberToken })).status,
    403,
  );
  assert.equal((await request("/api/me", { token: uploadKey })).status, 401);
  assert.equal(
    (
      await request("/api/me", {
        origin: "https://evil.example",
        token: ownerToken,
      })
    ).status,
    403,
  );
  assert.equal(
    (await request("/api/upload/status", { token: ownerToken })).status,
    403,
  );
  const csv = await request("/api/export.csv", { token: memberToken });
  assert.equal(csv.status, 200);
  assert.ok(!(await csv.text()).includes("300000"));
});
test("family bearer sees existing family totals and owner can still manage scoped metadata", async () => {
  let r = await request("/api/report", { token: familyToken });
  let b = await r.json();
  assert.equal(
    b.orders.reduce((n, o) => n + o.paid, 0),
    450000,
  );
  assert.deepEqual(b.accounts.map((a) => a.id).sort(), ["42", "43"]);
  assert.equal(
    (await request("/api/admin/users", { token: familyToken })).status,
    403,
  );
  r = await request("/api/admin/accounts/42", {
    method: "PATCH",
    token: ownerToken,
    body: { label: "Renamed", active: true },
  });
  assert.equal(r.status, 200);
  r = await request("/api/accounts", { token: memberToken });
  b = await r.json();
  assert.equal(b.accounts[0].label, "Renamed");
  assert.equal(
    (
      await request("/api/upload/status?accountId=42", {
        origin: "chrome-extension://" + "a".repeat(32),
        token: uploadKey,
      })
    ).status,
    200,
  );
});
test("revoked access and expired sessions remain enforced for Pages sessions", async () => {
  await db
    .prepare("UPDATE site_users SET active=0 WHERE id=?")
    .bind(memberId)
    .run();
  assert.equal(
    (await request("/api/report", { token: memberToken })).status,
    401,
  );
  await db
    .prepare("UPDATE sessions SET expires_at=0 WHERE token_hash=?")
    .bind(await hash(familyToken))
    .run();
  assert.equal((await request("/api/me", { token: familyToken })).status, 401);
});
test("Pages logout revokes its bearer while old same-origin sessions continue to work", async () => {
  assert.equal(
    (await request("/api/logout", { method: "POST", token: ownerToken }))
      .status,
    200,
  );
  assert.equal((await request("/api/me", { token: ownerToken })).status, 401);
  assert.equal(
    (await request("/api/me", { origin: apiOrigin, cookie: ownerCookie }))
      .status,
    200,
  );
});
