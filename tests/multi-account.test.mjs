import test from "node:test";
import assert from "node:assert/strict";
import { testApi } from "./postgres-fixture.mjs";
import { readFile, readdir } from "node:fs/promises";
import { hash } from "../server/worker/auth.js";
import { summarize } from "../server/shared/report.js";
const origin = "https://multi.test",
  setupToken = "m".repeat(43),
  ownerPassword = "owner-multi-test-password",
  viewerPassword = "viewer-legacy-password";
let mf,
  owner,
  memberId,
  member,
  familyId,
  family,
  keyAll,
  key42,
  key43,
  key42Id;
const cookie = (r) => r.headers.get("set-cookie")?.split(";")[0];
async function api(path, { method = "GET", body, session = owner, key } = {}) {
  const headers = { Origin: origin };
  if (session) headers.Cookie = session;
  if (key) headers.Authorization = "Bearer " + key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return mf.dispatchFetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
test.before(async () => {
  mf = await testApi({ setupHash: await hash(setupToken), origin: origin });
  const db = await mf.getD1Database("DB");
  const r = await api("/api/setup", {
    method: "POST",
    session: null,
    body: { setupToken, ownerPassword, viewerPassword },
  });
  assert.equal(r.status, 200);
  owner = cookie(r);
});
test.after(async () => {
  await mf?.dispose();
});
test("owner registers distinct Shopee accounts and creates a scoped member login", async () => {
  for (const [id, label] of [
    ["42", "Shopee Mẹ"],
    ["43", "Shopee Bố"],
  ]) {
    const r = await api("/api/admin/accounts", {
      method: "POST",
      body: { id, label },
    });
    assert.equal(r.status, 201);
  }
  const r = await api("/api/admin/users", {
    method: "POST",
    body: {
      username: "me",
      name: "Mẹ",
      password: "member-password-123",
      role: "member",
      accountIds: ["42"],
    },
  });
  assert.equal(r.status, 201);
  memberId = (await r.json()).id;
  const login = await api("/api/login", {
    method: "POST",
    session: null,
    body: { username: "me", password: "member-password-123" },
  });
  assert.equal(login.status, 200);
  member = cookie(login);
  const accounts = await (
    await api("/api/accounts", { session: member })
  ).json();
  assert.deepEqual(
    accounts.accounts.map((a) => a.id),
    ["42"],
  );
  assert.equal(
    (await api("/api/report?accountIds=43", { session: cookie(login) })).status,
    403,
  );
});
const sample = (id, paid, method = "card") => ({
  version: 1,
  source: "shopee.vn",
  accountId: id,
  syncedAt: Date.parse("2026-12-10T00:00:00Z"),
  coverage: { complete: true, pages: 1, skipped: 0 },
  orders: [
    {
      id: "10001",
      code: "VN10001",
      shop: "Shop thử",
      title: "Đơn thử",
      status: "completed",
      method,
      createdAt: Date.parse("2026-12-01T00:00:00Z"),
      paidAt: Date.parse("2026-12-02T00:00:00Z"),
      paid,
      refunded: null,
      currency: "VND",
      issues: [],
      paymentDetail: "Visa ****1234",
      paymentDetailSource: "api",
    },
  ],
});
test("collector keys store two independent snapshots with the same order ID", async () => {
  let r = await api("/api/admin/keys", {
    method: "POST",
    body: { label: "Máy quản trị", allAccounts: true },
  });
  assert.equal(r.status, 201);
  keyAll = (await r.json()).key;
  r = await api("/api/admin/keys", {
    method: "POST",
    body: { label: "Máy Mẹ", accountIds: ["42"] },
  });
  const k = await r.json();
  key42 = k.key;
  key42Id = k.id;
  r = await api("/api/admin/keys", {
    method: "POST",
    body: { label: "Máy Bố", accountIds: ["43"] },
  });
  key43 = (await r.json()).key;
  for (const [id, paid, key] of [
    ["42", 100000, key42],
    ["43", 200000, key43],
  ]) {
    r = await api("/api/upload", {
      method: "POST",
      session: null,
      key,
      body: { snapshot: sample(id, paid), expectedRevision: 0 },
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).accountId, id);
  }
  const data = await (await api("/api/report?accountIds=42,43")).json();
  assert.equal(data.orders.length, 2);
  assert.equal(summarize(data.orders).paid, 300000);
});
test("member APIs, exports and metadata never include an unassigned account", async () => {
  const data = await (await api("/api/report", { session: member })).json();
  assert.deepEqual(
    data.accounts.map((a) => a.id),
    ["42"],
  );
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].paid, 100000);
  assert.ok(!JSON.stringify(data).includes("Shopee Bố"));
  for (const ids of ["43", "42,43", "999"])
    assert.equal(
      (await api("/api/report?accountIds=" + ids, { session: member })).status,
      403,
    );
  assert.equal(
    (await api("/api/export.csv?accountIds=43", { session: member })).status,
    403,
  );
  const csv = await (
    await api("/api/export.csv?accountIds=42", { session: member })
  ).text();
  assert.ok(csv.includes("100000"));
  assert.ok(!csv.includes("200000"));
  assert.equal(
    (await api("/api/admin/users", { session: member })).status,
    403,
  );
  const attempt = await api("/api/login", {
    method: "POST",
    session: null,
    body: { username: "me", password: "member-password-123", role: "owner" },
  });
  assert.equal((await attempt.json()).role, "member");
  assert.equal(
    (await api("/api/report?accountIds=43", { session: cookie(attempt) }))
      .status,
    403,
  );
  assert.equal(
    (await api("/api/report", { session: null, key: key42 })).status,
    401,
  );
});
test("a family viewer can aggregate and select accounts but cannot administer", async () => {
  let r = await api("/api/admin/users", {
    method: "POST",
    body: {
      username: "quanly",
      name: "Xem gia đình",
      password: "family-view-password",
      role: "family",
      accountIds: [],
    },
  });
  familyId = (await r.json()).id;
  r = await api("/api/login", {
    method: "POST",
    session: null,
    body: { username: "quanly", password: "family-view-password" },
  });
  family = cookie(r);
  const all = await (await api("/api/report", { session: family })).json();
  assert.equal(summarize(all.orders).paid, 300000);
  const one = await (
    await api("/api/report?accountIds=43", { session: family })
  ).json();
  assert.equal(summarize(one.orders).paid, 200000);
  const none = await (
    await api("/api/report?accountIds=", { session: family })
  ).json();
  assert.equal(none.orders.length, 0);
  assert.equal(none.accounts.length, 0);
  assert.equal(
    (
      await api("/api/admin/keys", {
        method: "POST",
        session: family,
        body: { allAccounts: true },
      })
    ).status,
    403,
  );
});
test("scoped update keys cannot probe or overwrite another account", async () => {
  assert.equal(
    (
      await api("/api/upload/status?accountId=43", {
        session: null,
        key: key42,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api("/api/upload", {
        method: "POST",
        session: null,
        key: key42,
        body: { snapshot: sample("43", 1), expectedRevision: 1 },
      })
    ).status,
    403,
  );
  const current = await (await api("/api/report?accountIds=43")).json();
  assert.equal(current.orders[0].paid, 200000);
});
test("revoking view access takes effect in an existing session", async () => {
  assert.equal(
    (
      await api("/api/admin/users/" + memberId, {
        method: "PATCH",
        body: { accountIds: ["43"] },
      })
    ).status,
    200,
  );
  assert.equal(
    (await api("/api/report?accountIds=42", { session: member })).status,
    403,
  );
  assert.deepEqual(
    (
      await (await api("/api/accounts", { session: member })).json()
    ).accounts.map((a) => a.id),
    ["43"],
  );
  assert.equal(
    (
      await api("/api/admin/users/" + memberId, {
        method: "PATCH",
        body: { accountIds: ["42"] },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await api("/api/admin/users/" + familyId, {
        method: "PATCH",
        body: { role: "member" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api("/api/admin/users/" + familyId, {
        method: "PATCH",
        body: { role: "member", accountIds: ["42"] },
      })
    ).status,
    200,
  );
  assert.equal(
    (await api("/api/report?accountIds=43", { session: family })).status,
    403,
  );
  await api("/api/admin/users/" + familyId, {
    method: "PATCH",
    body: { role: "family", accountIds: [] },
  });
});
test("a collector can register a new account without granting old shared viewers access", async () => {
  const r = await api("/api/upload", {
    method: "POST",
    session: null,
    key: keyAll,
    body: { snapshot: sample("44", 25000, "wallet"), expectedRevision: 0 },
  });
  assert.equal(r.status, 200);
  const oldLogin = await api("/api/login", {
    method: "POST",
    session: null,
    body: { role: "viewer", password: viewerPassword },
  });
  const accounts = await (
    await api("/api/accounts", { session: cookie(oldLogin) })
  ).json();
  assert.deepEqual(accounts.accounts, []);
});
test("manual family instrument mappings combine across accounts without crossing viewer permissions", async () => {
  let r = await api("/api/admin/instruments", {
    method: "POST",
    body: { method: "card", name: "Thẻ ABC" },
  });
  assert.equal(r.status, 201);
  const instrumentId = (await r.json()).id;
  for (const id of ["42", "43"])
    assert.equal(
      (
        await api("/api/admin/annotations", {
          method: "POST",
          body: { accountId: id, orderIds: ["10001"], instrumentId },
        })
      ).status,
      200,
    );
  const report = await (
      await api("/api/report?accountIds=42,43", { session: family })
    ).json(),
    group = summarize(report.orders).groups.find((g) => g.id === "card");
  assert.equal(group.instruments.length, 1);
  assert.equal(group.instruments[0].paid, 300000);
  const own = await (await api("/api/report", { session: member })).json();
  assert.equal(own.orders[0].paymentDetail, "Thẻ ABC");
  assert.equal(summarize(own.orders).paid, 100000);
  assert.equal(
    (
      await api("/api/admin/annotations", {
        method: "POST",
        session: member,
        body: { accountId: "43", orderIds: ["10001"], instrumentId },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api("/api/admin/annotations", {
        method: "POST",
        body: { accountId: "44", orderIds: ["10001"], instrumentId },
      })
    ).status,
    400,
  );
  const csv = await (
    await api("/api/export.csv?accountIds=42", { session: member })
  ).text();
  assert.ok(csv.includes("Thẻ ABC"));
  assert.ok(!csv.includes("Shopee Bố"));
});
test("account locks and key revocation are enforced before reading or updating data", async () => {
  await api("/api/admin/accounts/43", {
    method: "PATCH",
    body: { active: false },
  });
  assert.equal(
    (await api("/api/report?accountIds=43", { session: family })).status,
    403,
  );
  assert.equal(
    (
      await api("/api/upload/status?accountId=43", {
        session: null,
        key: key43,
      })
    ).status,
    403,
  );
  await api("/api/admin/accounts/43", {
    method: "PATCH",
    body: { active: true },
  });
  await api("/api/admin/keys/" + key42Id, { method: "DELETE" });
  assert.equal(
    (
      await api("/api/upload/status?accountId=42", {
        session: null,
        key: key42,
      })
    ).status,
    401,
  );
  await api("/api/admin/users/" + memberId, {
    method: "PATCH",
    body: { active: false },
  });
  assert.equal((await api("/api/report", { session: member })).status, 401);
});
