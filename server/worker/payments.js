import { HttpError } from "./auth.js";
import { accountId, readAccountSnapshot, label } from "./accounts.js";
import { safePaymentDetail } from "../shared/instruments.js";
import { METHODS } from "../shared/methods.js";
import { idOf } from "../shared/model.js";
export async function listInstruments(env) {
  return (
    await env.DB.prepare(
      "SELECT id,method,name,active FROM payment_instruments ORDER BY name",
    ).all()
  ).results.map((r) => ({ ...r, active: Boolean(r.active) }));
}
export async function createInstrument(env, body) {
  if (!METHODS.some((m) => m.id === body.method))
    throw new HttpError(400, "Hình thức thanh toán không hợp lệ.");
  const name = safePaymentDetail(label(body.name, 100));
  if (!name) throw new HttpError(400, "Cần tên nguồn thanh toán.");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO payment_instruments (id,method,name) VALUES (?,?,?)",
  )
    .bind(id, body.method, name)
    .run();
  return { id };
}
export async function updateInstrument(env, id, body) {
  const row = await env.DB.prepare(
    "SELECT id,active FROM payment_instruments WHERE id=?",
  )
    .bind(id)
    .first();
  if (!row) throw new HttpError(404, "Không tìm thấy nguồn thanh toán.");
  const name = safePaymentDetail(label(body.name, 100));
  await env.DB.prepare(
    "UPDATE payment_instruments SET name=?,active=? WHERE id=?",
  )
    .bind(
      name,
      body.active === undefined ? row.active : body.active === false ? 0 : 1,
      id,
    )
    .run();
  return { ok: true };
}
export async function annotateOrders(env, body) {
  const id = accountId(body.accountId);
  if (
    !Array.isArray(body.orderIds) ||
    body.orderIds.length < 1 ||
    body.orderIds.length > 50
  )
    throw new HttpError(400, "Mỗi lần chọn từ 1 đến 50 đơn.");
  let orderIds;
  try {
    orderIds = [...new Set(body.orderIds.map(idOf))];
  } catch {
    throw new HttpError(400, "Mã đơn không hợp lệ.");
  }
  const { snapshot } = await readAccountSnapshot(env, id);
  if (!snapshot) throw new HttpError(400, "Tài khoản chưa có đơn.");
  const rows = orderIds.map((code) =>
    snapshot.orders.find((o) => o.id === code),
  );
  if (rows.some((r) => !r))
    throw new HttpError(400, "Có đơn không thuộc tài khoản đã chọn.");
  let instrument = null;
  if (body.instrumentId) {
    instrument = await env.DB.prepare(
      "SELECT * FROM payment_instruments WHERE id=? AND active=1",
    )
      .bind(body.instrumentId)
      .first();
    if (!instrument || rows.some((r) => r.method !== instrument.method))
      throw new HttpError(
        400,
        "Nguồn thanh toán phải cùng hình thức với các đơn đã chọn.",
      );
  }
  await env.DB.batch(
    orderIds.map((code) =>
      instrument
        ? env.DB.prepare(
            "INSERT INTO payment_annotations (account_id,order_id,instrument_id) VALUES (?,?,?) ON CONFLICT(account_id,order_id) DO UPDATE SET instrument_id=excluded.instrument_id",
          ).bind(id, code, instrument.id)
        : env.DB.prepare(
            "DELETE FROM payment_annotations WHERE account_id=? AND order_id=?",
          ).bind(id, code),
    ),
  );
  return { ok: true, count: orderIds.length };
}
