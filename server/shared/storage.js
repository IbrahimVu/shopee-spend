import { METHODS, STATUS } from "./methods.js";
import { idOf } from "./model.js";
import { safePaymentDetail } from "./instruments.js";
export const SNAPSHOT_KEY = "shopee-spend-snapshot-v1";
const ISSUES = new Set([
  "missing_paid",
  "missing_created",
  "missing_payment_date",
  "missing_method",
  "unsupported_currency",
  "unknown_refund",
]);
function requireThat(condition, message) {
  if (!condition) throw new Error(`Dữ liệu sao lưu không hợp lệ: ${message}`);
}
function text(value, size) {
  requireThat(
    typeof value === "string" && value.length <= size,
    "trường văn bản.",
  );
  return value;
}
function amount(value) {
  requireThat(
    value === null || (Number.isSafeInteger(value) && value >= 0),
    "số tiền.",
  );
  return value;
}
function timestamp(value, nullable = true) {
  requireThat(
    (value === null && nullable) ||
      (Number.isSafeInteger(value) &&
        value >= Date.UTC(2009, 0, 1) &&
        value < Date.UTC(2100, 0, 1)),
    "mốc thời gian.",
  );
  return value;
}
export function validateSnapshot(input) {
  requireThat(
    input?.version === 1 && input.source === "shopee.vn",
    "phiên bản hoặc nguồn.",
  );
  const accountId = idOf(input.accountId);
  requireThat(
    input.coverage?.complete === true,
    "phiên đồng bộ chưa hoàn tất.",
  );
  requireThat(
    Number.isSafeInteger(input.coverage.pages) &&
      input.coverage.pages >= 1 &&
      input.coverage.pages <= 2500,
    "số trang.",
  );
  requireThat(
    Number.isSafeInteger(input.coverage.skipped) && input.coverage.skipped >= 0,
    "số mục bỏ qua.",
  );
  requireThat(
    Array.isArray(input.orders) && input.orders.length <= 50000,
    "danh sách đơn.",
  );
  const orders = input.orders.map((o) => {
    requireThat(
      METHODS.some((m) => m.id === o?.method) &&
        Object.hasOwn(STATUS, o?.status),
      "phương thức hoặc trạng thái.",
    );
    requireThat(
      Array.isArray(o.issues) &&
        o.issues.length <= 10 &&
        o.issues.every((i) => ISSUES.has(i)),
      "cờ dữ liệu.",
    );
    const currency = text(o.currency, 10);
    requireThat(
      currency === "VND" || (o.paid === null && o.refunded === null),
      "không được cộng lẫn loại tiền.",
    );
    return {
      id: idOf(o.id),
      code: text(o.code, 80),
      shop: text(o.shop, 200),
      title: text(o.title, 200),
      status: o.status,
      method: o.method,
      paymentDetail: safePaymentDetail(o.paymentDetail),
      paymentDetailSource: safePaymentDetail(o.paymentDetail)
        ? "api"
        : "unknown",
      createdAt: timestamp(o.createdAt),
      paidAt: timestamp(o.paidAt),
      paid: amount(o.paid),
      refunded: amount(o.refunded),
      currency,
      issues: [...new Set(o.issues)],
    };
  });
  return {
    version: 1,
    source: "shopee.vn",
    accountId,
    syncedAt: timestamp(input.syncedAt, false),
    coverage: {
      complete: true,
      pages: input.coverage.pages,
      skipped: input.coverage.skipped,
    },
    orders: [...new Map(orders.map((o) => [o.id, o])).values()],
  };
}
export async function loadSnapshot() {
  const data = await chrome.storage.local.get(SNAPSHOT_KEY);
  return data[SNAPSHOT_KEY] ? validateSnapshot(data[SNAPSHOT_KEY]) : null;
}
export async function saveSnapshot(value) {
  const safe = validateSnapshot(value);
  try {
    await chrome.storage.local.set({ [SNAPSHOT_KEY]: safe });
  } catch {
    throw new Error(
      "Không lưu được dữ liệu trong trình duyệt (có thể đã hết dung lượng). Bản cũ được giữ nguyên.",
    );
  }
  return safe;
}
export async function clearSnapshot() {
  await chrome.storage.local.remove(SNAPSHOT_KEY);
}
export async function withWriteLock(action) {
  return navigator.locks.request(
    "shopee-spend-write",
    { ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw new Error(
          "Một tab báo cáo khác đang đồng bộ hoặc ghi dữ liệu. Hãy đợi tab đó hoàn tất.",
        );
      return action();
    },
  );
}
