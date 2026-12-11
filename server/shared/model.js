import { classifyMethod } from "./methods.js";
import { paymentDetailFrom } from "./instruments.js";

export function toDong(value) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    (typeof value === "number" && !Number.isSafeInteger(value))
  )
    return null;
  const str = String(value);
  if (!/^\d+$/.test(str) || str.length > 30) return null;
  const units = BigInt(str);
  if (
    units % 100000n !== 0n ||
    units / 100000n > BigInt(Number.MAX_SAFE_INTEGER)
  )
    return null;
  return Number(units / 100000n);
}
export function toTimestamp(value) {
  if (
    !["number", "string"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  )
    return null;
  const number = Number(value);
  const ms = number < 100000000000 ? number * 1000 : number;
  return Number.isSafeInteger(ms) &&
    ms >= Date.UTC(2009, 0, 1) &&
    ms < Date.UTC(2100, 0, 1)
    ? ms
    : null;
}
export function idOf(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value))
    throw new Error("Mã đơn đã mất độ chính xác; không thể đọc an toàn.");
  if (
    !["number", "string"].includes(typeof value) ||
    !/^\d{1,30}$/.test(String(value))
  )
    throw new Error("Không đọc được mã đơn hợp lệ.");
  return String(value);
}
function safeText(value, limit = 200) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}
function rowValue(rows, label) {
  return Array.isArray(rows)
    ? rows.find((r) => r?.info_label?.text === label)?.info_value?.value
    : undefined;
}

export function normalizeOrder(entry, response) {
  const id = idOf(entry?.info_card?.order_id ?? entry?.order_id);
  const data = response?.data ?? response?.new_data;
  if (!data || (!data.info_card && !data.processing_info))
    throw new Error(`Chi tiết đơn ${id} có cấu trúc không được hỗ trợ.`);
  const detailId = data.order_id ?? data.info_card?.order_id;
  if (detailId != null && idOf(detailId) !== id)
    throw new Error("Mã đơn trong chi tiết không khớp danh sách.");
  const card = data.info_card ?? {};
  const parcels = Array.isArray(card.parcel_cards) ? card.parcel_cards : [];
  const currencies = [
    ...new Set(
      [card.currency, ...parcels.map((p) => p?.payment_info?.currency)].filter(
        Boolean,
      ),
    ),
  ];
  const currency =
    currencies.length === 0
      ? "VND"
      : currencies.length === 1
        ? currencies[0]
        : "MIXED";
  const paid = currency === "VND" ? toDong(card.amount_paid) : null;
  const refunded =
    currency === "VND"
      ? toDong(data.refund_info?.refunded_amount ?? card.refunded_amount)
      : null;
  const rows = data.processing_info?.info_rows;
  const createdAt = toTimestamp(rowValue(rows, "label_odp_order_time"));
  const paidAt = toTimestamp(rowValue(rows, "label_odp_payment_time"));
  const method = classifyMethod(
    data.payment_method?.payment_channel_name?.text,
  );
  const paymentDetail = paymentDetailFrom(data.payment_method, method);
  const status =
    {
      3: "completed",
      4: "cancelled",
      7: "shipping",
      8: "shipping",
      9: "pending",
      12: "returned",
    }[entry.list_type] ?? "other";
  const firstCard = entry.info_card?.order_list_cards?.[0] ?? parcels[0];
  const firstProduct = firstCard?.product_info?.item_groups?.[0]?.items?.[0];
  const issues = [];
  if (paid === null) issues.push("missing_paid");
  if (createdAt === null) issues.push("missing_created");
  if (paidAt === null) issues.push("missing_payment_date");
  if (method === "unknown") issues.push("missing_method");
  if (currency !== "VND") issues.push("unsupported_currency");
  if (["cancelled", "returned"].includes(status) && refunded === null)
    issues.push("unknown_refund");
  return {
    id,
    code: safeText(data.processing_info?.order_sn, 80) || id,
    shop: safeText(firstCard?.shop_info?.shop_name) || "Chưa rõ shop",
    title: safeText(firstProduct?.name) || "Đơn hàng Shopee",
    status,
    method,
    paymentDetail,
    paymentDetailSource: paymentDetail ? "api" : "unknown",
    createdAt,
    paidAt,
    paid,
    refunded,
    currency: safeText(currency, 10),
    issues,
  };
}

export function readPage(response, offset, limit) {
  if (!response || (response.error != null && String(response.error) !== "0"))
    throw new Error("Shopee từ chối đọc danh sách. Hãy kiểm tra đăng nhập.");
  const modern = response.new_data ?? response.data?.new_data;
  // Shopee's final page may contain only its terminal cursor, with no list.
  if (
    modern?.next_offset === -1 &&
    !Object.hasOwn(modern, "order_or_checkout_data") &&
    response.data?.order_data?.details_list === undefined &&
    response.data?.details_list === undefined
  )
    return { orders: [], next: null, skipped: 0 };
  let entries,
    cursor,
    hasCursor = false,
    modernShape = false;
  if (modern && Array.isArray(modern.order_or_checkout_data)) {
    modernShape = true;
    entries = modern.order_or_checkout_data;
    hasCursor = Object.hasOwn(modern, "next_offset");
    cursor = modern.next_offset;
  } else {
    const old = Array.isArray(response.data?.order_data?.details_list)
      ? response.data.order_data
      : response.data;
    if (!Array.isArray(old?.details_list))
      throw new Error(
        "Cấu trúc danh sách Shopee chưa được nhận diện. Bấm Sao chép chẩn đoán để lấy thông tin lỗi.",
      );
    entries = old.details_list;
    for (const obj of [old, response.data])
      if (Object.hasOwn(obj, "next_offset")) {
        hasCursor = true;
        cursor = obj.next_offset;
        break;
      }
  }
  const orders = [];
  let skipped = 0;
  for (const wrapper of entries) {
    const entry = modernShape ? wrapper?.order_list_detail : wrapper;
    if (!entry && modernShape && wrapper?.checkout_list_detail) {
      skipped++;
      continue;
    }
    if (!entry || (entry.info_card?.order_id == null && entry.order_id == null))
      throw new Error("Cấu trúc mục đơn hàng không được hỗ trợ.");
    idOf(entry.info_card?.order_id ?? entry.order_id);
    orders.push(entry);
  }
  let next;
  if (hasCursor) {
    if (
      typeof cursor !== "number" ||
      !Number.isSafeInteger(cursor) ||
      cursor < -1
    )
      throw new Error("Con trỏ phân trang Shopee không hợp lệ.");
    next = cursor === -1 ? null : cursor;
  } else {
    if (modernShape) throw new Error("Thiếu con trỏ phân trang Shopee.");
    next = entries.length === 0 ? null : offset + limit;
  }
  return { orders, next, skipped };
}
