import { METHODS, fold } from "./methods.js";
import { instrumentKey } from "./instruments.js";
export const orderKey = (o) => `${o.accountId ?? ""}:${o.id}`;
export function vietnamDay(ms) {
  if (!Number.isSafeInteger(ms)) return null;
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
}
export function validateFilters(filters) {
  for (const value of [filters.from, filters.to]) {
    if (!value) continue;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      throw new Error("Ngày lọc không hợp lệ.");
  }
  if (filters.from && filters.to && filters.from > filters.to)
    throw new Error("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.");
  if (filters.basis && !["createdAt", "paidAt"].includes(filters.basis))
    throw new Error("Loại ngày không hợp lệ.");
}
export function filterOrders(orders, filters = {}) {
  validateFilters(filters);
  const basis = filters.basis ?? "createdAt";
  const methods = new Set(filters.methods ?? METHODS.map((m) => m.id));
  const query = fold(filters.query).trim();
  const unique = [...new Map(orders.map((o) => [orderKey(o), o])).values()];
  return unique.filter((o) => {
    if (
      Array.isArray(filters.accountIds) &&
      !filters.accountIds.includes(o.accountId)
    )
      return false;
    if (filters.instrument && instrumentKey(o) !== filters.instrument)
      return false;
    if (!methods.has(o.method)) return false;
    if (
      filters.status &&
      filters.status !== "all" &&
      filters.status !== o.status
    )
      return false;
    if (
      query &&
      !fold(
        `${o.id} ${o.code} ${o.shop} ${o.title} ${o.accountLabel ?? ""} ${o.paymentDetail ?? ""}`,
      ).includes(query)
    )
      return false;
    const day = vietnamDay(o[basis]);
    if (!day) return false;
    return (
      (!filters.from || day >= filters.from) &&
      (!filters.to || day <= filters.to)
    );
  });
}
export const ORDER_SORTS = [
  "date-desc",
  "date-asc",
  "amount-desc",
  "amount-asc",
];
export const normalizeOrderSort = (value) =>
  ORDER_SORTS.includes(value) ? value : "date-desc";

// Unknown values stay last in both directions; zero is a real amount.
export function sortOrders(
  orders,
  { sort = "date-desc", basis = "createdAt" } = {},
) {
  const mode = normalizeOrderSort(sort);
  const date = basis === "paidAt" ? "paidAt" : "createdAt";
  const compare = (a, b, direction) => {
    const knownA = Number.isSafeInteger(a),
      knownB = Number.isSafeInteger(b);
    if (!knownA || !knownB) return knownA ? -1 : knownB ? 1 : 0;
    return direction * (a - b);
  };
  return [...orders].sort((a, b) => {
    const primary = mode.startsWith("amount-")
      ? compare(a.paid, b.paid, mode === "amount-asc" ? 1 : -1)
      : compare(a[date], b[date], mode === "date-asc" ? 1 : -1);
    return (
      primary ||
      compare(a[date], b[date], -1) ||
      orderKey(a).localeCompare(orderKey(b))
    );
  });
}

export function summarize(orders) {
  const unique = [...new Map(orders.map((o) => [orderKey(o), o])).values()];
  const result = {
    count: unique.length,
    paid: 0,
    refunded: 0,
    knownPaid: 0,
    knownRefund: 0,
    missingPaid: 0,
    unknownRefund: 0,
    net: null,
    groups: [],
  };
  for (const o of unique) {
    if (o.paid === null) result.missingPaid++;
    else {
      result.paid += o.paid;
      result.knownPaid++;
    }
    if (o.refunded === null) result.unknownRefund++;
    else {
      result.refunded += o.refunded;
      result.knownRefund++;
    }
  }
  if (
    !Number.isSafeInteger(result.paid) ||
    !Number.isSafeInteger(result.refunded)
  )
    throw new Error(
      "Tổng tiền vượt giới hạn tính chính xác. Hãy thu hẹp bộ lọc.",
    );
  if (result.missingPaid === 0 && result.unknownRefund === 0)
    result.net = result.paid - result.refunded;
  result.groups = METHODS.map((method) => {
    const rows = unique.filter((o) => o.method === method.id);
    const amounts = rows.filter((o) => o.paid !== null);
    const buckets = new Map();
    for (const order of rows) {
      const key = instrumentKey(order);
      if (!buckets.has(key))
        buckets.set(key, {
          key,
          label: order.paymentDetail || "Chưa xác định thẻ / nguồn",
          accountLabel: order.paymentInstrumentId
            ? ""
            : order.accountLabel || "",
          count: 0,
          paid: 0,
          knownPaid: 0,
          source: order.paymentDetailSource ?? "unknown",
        });
      const bucket = buckets.get(key);
      bucket.count++;
      if (order.paid !== null) {
        bucket.paid += order.paid;
        bucket.knownPaid++;
      }
    }
    return {
      ...method,
      count: rows.length,
      knownPaid: amounts.length,
      paid: amounts.reduce((sum, o) => sum + o.paid, 0),
      missingPaid: rows.length - amounts.length,
      instruments: [...buckets.values()].sort(
        (a, b) => b.paid - a.paid || a.label.localeCompare(b.label),
      ),
    };
  });
  return result;
}
