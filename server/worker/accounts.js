import { HttpError } from "./auth.js";
import { idOf } from "../shared/model.js";
import { validateSnapshot } from "../shared/storage.js";
export const household = (env) =>
  env.DB.prepare("SELECT * FROM household WHERE id = 1").first();
export async function requireHousehold(env) {
  const row = await household(env);
  if (!row) throw new HttpError(409, "Chưa thiết lập website.");
  return row;
}
export function accountId(value) {
  try {
    return idOf(value);
  } catch {
    throw new HttpError(400, "Mã tài khoản Shopee không hợp lệ.");
  }
}
export function label(value, max = 80) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new HttpError(400, `Tên phải có từ 1 đến ${max} ký tự.`);
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}
export async function ensureLegacyAccount(env) {
  const old = await requireHousehold(env);
  if (old.source_account) {
    const inserted = await env.DB.prepare(
      "INSERT OR IGNORE INTO shopee_accounts (id,label,current_key,content_hash,synced_at,uploaded_at,revision) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(
        old.source_account,
        "Shopee " + old.source_account,
        old.current_key,
        old.content_hash,
        old.synced_at,
        old.uploaded_at,
        old.revision,
      )
      .run();
    if (inserted.meta.changes && old.current_key) {
      const object = await env.BUCKET.get(old.current_key);
      if (object) {
        try {
          const value = JSON.parse(await object.text());
          await env.DB.prepare(
            "UPDATE shopee_accounts SET order_count = ? WHERE id = ? AND current_key = ?",
          )
            .bind(
              Array.isArray(value.orders) ? value.orders.length : 0,
              old.source_account,
              old.current_key,
            )
            .run();
        } catch {}
      }
    }
  }
  return old;
}
export async function getAccount(env, id) {
  return env.DB.prepare("SELECT * FROM shopee_accounts WHERE id = ?")
    .bind(accountId(id))
    .first();
}
export function publicAccount(row) {
  return {
    id: row.id,
    label: row.label,
    revision: row.revision,
    syncedAt: row.synced_at,
    uploadedAt: row.uploaded_at,
    orderCount: row.order_count,
    active: Boolean(row.active),
    hasData: Boolean(row.current_key),
  };
}
export async function visibleAccounts(env, session) {
  const old = await ensureLegacyAccount(env);
  let result;
  if (session.role === "owner" || session.role === "family")
    result = await env.DB.prepare(
      "SELECT * FROM shopee_accounts WHERE active = 1 ORDER BY label,id",
    ).all();
  else if (session.legacy) {
    result = await env.DB.prepare(
      "SELECT * FROM shopee_accounts WHERE active = 1 AND id = ?",
    )
      .bind(old.source_account ?? "")
      .all();
  } else
    result = await env.DB.prepare(
      "SELECT a.* FROM shopee_accounts a JOIN account_access p ON p.account_id = a.id WHERE p.user_id = ? AND a.active = 1 ORDER BY a.label,a.id",
    )
      .bind(session.userId)
      .all();
  return result.results;
}
export function parseSelected(url) {
  const raw = url.searchParams.get("accountIds");
  if (raw === null) return undefined;
  if (!raw) return [];
  const ids = [...new Set(raw.split(",").map(accountId))];
  if (ids.length > 100) throw new HttpError(400, "Chọn tối đa 100 tài khoản.");
  return ids;
}
export async function authorizedAccounts(env, session, selected) {
  const allowed = await visibleAccounts(env, session);
  if (selected === undefined) return allowed;
  if (selected.some((id) => !allowed.some((a) => a.id === id)))
    throw new HttpError(
      403,
      "Bạn không có quyền xem một hoặc nhiều tài khoản đã chọn.",
    );
  return allowed.filter((a) => selected.includes(a.id));
}
export async function readAccountSnapshot(env, id) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const account = await getAccount(env, id);
    if (!account) throw new HttpError(404, "Không tìm thấy tài khoản.");
    if (!account.current_key) return { account, snapshot: null };
    const object = await env.BUCKET.get(account.current_key);
    if (!object) continue;
    const snapshot = validateSnapshot(JSON.parse(await object.text()));
    if (snapshot.accountId !== account.id)
      throw new HttpError(
        503,
        "Dữ liệu tài khoản không khớp. Vui lòng thử lại sau.",
      );
    return { account, snapshot };
  }
  throw new HttpError(503, "Dữ liệu đang cập nhật, hãy tải lại sau giây lát.");
}
export async function reportFor(env, session, selected) {
  const accounts = await authorizedAccounts(env, session, selected),
    orders = [];
  let skipped = 0;
  for (const row of accounts) {
    const { snapshot } = await readAccountSnapshot(env, row.id);
    if (!snapshot) continue;
    const annotations = await env.DB.prepare(
      "SELECT p.order_id,p.instrument_id,i.name,i.method FROM payment_annotations p JOIN payment_instruments i ON i.id = p.instrument_id WHERE p.account_id = ?",
    )
      .bind(row.id)
      .all();
    const mappings = new Map(annotations.results.map((p) => [p.order_id, p]));
    for (const order of snapshot.orders) {
      const annotation = mappings.get(order.id);
      const extra =
        annotation && annotation.method === order.method
          ? {
              paymentDetail: annotation.name,
              paymentDetailSource: "manual",
              paymentInstrumentId: annotation.instrument_id,
            }
          : {};
      orders.push({
        ...order,
        ...extra,
        accountId: row.id,
        accountLabel: row.label,
      });
    }
    skipped += snapshot.coverage.skipped;
    if (orders.length > 50000)
      throw new HttpError(
        413,
        "Báo cáo quá lớn. Hãy chọn ít tài khoản hơn để xem đầy đủ.",
      );
  }
  return { version: 3, accounts: accounts.map(publicAccount), orders, skipped };
}
export async function validateAccountIds(env, value) {
  if (!Array.isArray(value) || value.length > 100)
    throw new HttpError(400, "Danh sách tài khoản không hợp lệ.");
  const ids = [...new Set(value.map(accountId))];
  for (const id of ids)
    if (!(await getAccount(env, id)))
      throw new HttpError(400, "Có tài khoản Shopee chưa được đăng ký.");
  return ids;
}
export async function createAccount(env, id, name, revision = 0) {
  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM shopee_accounts",
  ).first();
  if (count.n >= 100)
    throw new HttpError(400, "Đã đạt giới hạn 100 tài khoản Shopee.");
  return env.DB.prepare(
    "INSERT OR IGNORE INTO shopee_accounts (id,label,revision) VALUES (?,?,?)",
  )
    .bind(accountId(id), label(name), revision)
    .run();
}
export async function clearAccount(env, id, ctx) {
  const row = await getAccount(env, id);
  if (!row) throw new HttpError(404, "Không tìm thấy tài khoản.");
  const result = await env.DB.prepare(
    "UPDATE shopee_accounts SET current_key=NULL,content_hash=NULL,synced_at=NULL,uploaded_at=NULL,order_count=0,revision=revision+1 WHERE id=? AND revision=?",
  )
    .bind(row.id, row.revision)
    .run();
  if (result.meta.changes !== 1)
    throw new HttpError(409, "Có lượt cập nhật khác, vui lòng thử lại.");
  await env.DB.prepare(
    "UPDATE household SET current_key=NULL,content_hash=NULL,synced_at=NULL,uploaded_at=NULL,revision=? WHERE id=1 AND source_account=?",
  )
    .bind(row.revision + 1, row.id)
    .run();
  if (row.current_key) ctx.waitUntil(env.BUCKET.delete(row.current_key));
  return row.revision + 1;
}
