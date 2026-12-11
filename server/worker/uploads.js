import { HttpError, hash, tokenMatches, randomToken } from "./auth.js";
import {
  requireHousehold,
  ensureLegacyAccount,
  getAccount,
  createAccount,
  accountId,
  label,
  validateAccountIds,
  publicAccount,
} from "./accounts.js";
import { validateSnapshot } from "../shared/storage.js";
import { bodyJson, json } from "./http.js";
export async function uploadGrant(request, env) {
  const old = await requireHousehold(env);
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (typeof token !== "string" || token.length < 32 || token.length > 128)
    throw new HttpError(401, "Mã cập nhật không hợp lệ hoặc đã bị thu hồi.");
  const row = await env.DB.prepare(
    "SELECT id,all_accounts FROM upload_keys WHERE token_hash=? AND active=1",
  )
    .bind(await hash(token))
    .first();
  if (row) {
    const ids = await env.DB.prepare(
      "SELECT account_id FROM upload_access WHERE key_id=?",
    )
      .bind(row.id)
      .all();
    await ensureLegacyAccount(env);
    return {
      legacy: false,
      allAccounts: Boolean(row.all_accounts),
      accountIds: ids.results.map((r) => r.account_id),
    };
  }
  if (!(await tokenMatches(token, old.upload_hash)))
    throw new HttpError(401, "Mã cập nhật không hợp lệ hoặc đã bị thu hồi.");
  await ensureLegacyAccount(env);
  return {
    legacy: true,
    allAccounts: false,
    accountIds: old.source_account ? [old.source_account] : [],
    old,
  };
}
function allow(grant, id) {
  if (
    !grant.allAccounts &&
    !grant.accountIds.includes(id) &&
    !(grant.legacy && !grant.old.source_account)
  )
    throw new HttpError(
      403,
      "Mã cập nhật không có quyền ghi tài khoản Shopee này.",
    );
}
export async function uploadStatus(request, env) {
  const grant = await uploadGrant(request, env),
    raw = new URL(request.url).searchParams.get("accountId");
  const id = raw
    ? accountId(raw)
    : grant.legacy
      ? grant.old.source_account
      : grant.accountIds.length === 1
        ? grant.accountIds[0]
        : null;
  if (id) allow(grant, id);
  const row = id ? await getAccount(env, id) : null;
  if (row && !row.active)
    throw new HttpError(403, "Tài khoản Shopee này đã bị tạm khóa.");
  return {
    protocol: 3,
    accountId: id,
    revision: row?.revision ?? (grant.legacy && !id ? grant.old.revision : 0),
    syncedAt: row?.synced_at ?? null,
    sourceAccount: id,
    registered: Boolean(row),
    scope: { allAccounts: grant.allAccounts, accountIds: grant.accountIds },
  };
}
export async function uploadSnapshot(request, env, ctx, cors) {
  const grant = await uploadGrant(request, env),
    body = await bodyJson(request, 10000000);
  let snapshot;
  try {
    snapshot = validateSnapshot(body.snapshot);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  const id = snapshot.accountId;
  allow(grant, id);
  if (grant.legacy && !grant.old.source_account) {
    await env.DB.prepare(
      "UPDATE household SET source_account=? WHERE id=1 AND source_account IS NULL",
    )
      .bind(id)
      .run();
    const current = await requireHousehold(env);
    if (current.source_account !== id)
      throw new HttpError(
        403,
        "Mã cập nhật cũ đã được gắn với tài khoản khác.",
      );
  }
  let row = await getAccount(env, id);
  if (!row) {
    if (!grant.allAccounts && !grant.legacy)
      throw new HttpError(403, "Tài khoản chưa được cấp quyền cập nhật.");
    await createAccount(
      env,
      id,
      grant.allAccounts && body.accountLabel
        ? body.accountLabel
        : "Shopee " + id,
      grant.legacy ? grant.old.revision : 0,
    );
    row = await getAccount(env, id);
  }
  if (!row.active)
    throw new HttpError(403, "Tài khoản Shopee này đã bị tạm khóa.");
  if (
    !Number.isSafeInteger(body.expectedRevision) ||
    body.expectedRevision !== row.revision
  )
    throw new HttpError(
      409,
      "Website đã có thay đổi cho tài khoản này. Hãy bấm cập nhật lại.",
    );
  if (row.synced_at && snapshot.syncedAt < row.synced_at)
    throw new HttpError(
      409,
      "Bản trong tiện ích cũ hơn dữ liệu trên website. Hãy quét lại tài khoản này.",
    );
  const text = JSON.stringify(snapshot),
    digest = await hash(text);
  if (row.content_hash === digest)
    return json(
      {
        ok: true,
        accountId: id,
        unchanged: true,
        revision: row.revision,
        syncedAt: row.synced_at,
      },
      200,
      cors,
    );
  const key = `snapshots/${id}/${crypto.randomUUID()}.json`,
    now = Date.now();
  await env.BUCKET.put(key, text, {
    httpMetadata: { contentType: "application/json" },
  });
  let result;
  try {
    result = await env.DB.prepare(
      "UPDATE shopee_accounts SET current_key=?,content_hash=?,synced_at=?,uploaded_at=?,order_count=?,revision=revision+1 WHERE id=? AND revision=? AND active=1",
    )
      .bind(
        key,
        digest,
        snapshot.syncedAt,
        now,
        snapshot.orders.length,
        id,
        row.revision,
      )
      .run();
  } catch (error) {
    await env.BUCKET.delete(key);
    throw error;
  }
  if (result.meta.changes !== 1) {
    await env.BUCKET.delete(key);
    throw new HttpError(
      409,
      "Có lượt cập nhật khác vừa hoàn tất. Hãy thử lại.",
    );
  }
  await env.DB.prepare(
    "UPDATE household SET current_key=?,content_hash=?,synced_at=?,uploaded_at=?,revision=? WHERE id=1 AND source_account=?",
  )
    .bind(key, digest, snapshot.syncedAt, now, row.revision + 1, id)
    .run();
  if (row.current_key) ctx.waitUntil(env.BUCKET.delete(row.current_key));
  return json(
    {
      ok: true,
      accountId: id,
      unchanged: false,
      revision: row.revision + 1,
      syncedAt: snapshot.syncedAt,
      orders: snapshot.orders.length,
    },
    200,
    cors,
  );
}
export async function createUploadKey(env, body) {
  const allAccounts = body.allAccounts === true,
    ids = await validateAccountIds(env, body.accountIds ?? []);
  if (!allAccounts && !ids.length)
    throw new HttpError(400, "Chọn ít nhất một tài khoản được cập nhật.");
  const token = randomToken(),
    id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO upload_keys (id,label,token_hash,all_accounts,created_at) VALUES (?,?,?,?,?)",
    ).bind(
      id,
      label(body.label || "Máy quét"),
      await hash(token),
      allAccounts ? 1 : 0,
      Date.now(),
    ),
    ...ids.map((account) =>
      env.DB.prepare(
        "INSERT INTO upload_access (key_id,account_id) VALUES (?,?)",
      ).bind(id, account),
    ),
  ]);
  return { id, key: token };
}
export async function listUploadKeys(env) {
  const rows = await env.DB.prepare(
    "SELECT id,label,all_accounts,active,created_at FROM upload_keys ORDER BY created_at DESC",
  ).all();
  const access = await env.DB.prepare(
    "SELECT key_id,account_id FROM upload_access",
  ).all();
  const result = rows.results.map((r) => ({
    id: r.id,
    label: r.label,
    allAccounts: Boolean(r.all_accounts),
    active: Boolean(r.active),
    createdAt: r.created_at,
    accountIds: access.results
      .filter((a) => a.key_id === r.id)
      .map((a) => a.account_id),
  }));
  const old = await requireHousehold(env);
  if (old.upload_hash)
    result.push({
      id: "legacy",
      label: "Mã cũ — tài khoản ban đầu",
      allAccounts: false,
      active: true,
      accountIds: old.source_account ? [old.source_account] : [],
    });
  return result;
}
