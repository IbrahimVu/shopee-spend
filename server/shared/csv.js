import { methodLabel, STATUS } from "./methods.js";
export function displayDate(ms) {
  return ms === null
    ? ""
    : new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(ms);
}
function cell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (
    (typeof value === "string" && /^[\s]*[=+@-]/.test(str)) ||
    (typeof value === "string" && /^[\t\r\n]/.test(str))
  )
    str = `'${str}`;
  return `"${str.replaceAll('"', '""')}"`;
}
export function makeCsv(orders) {
  const rows = [
    [
      "Mã đơn",
      "Shop",
      "Sản phẩm đầu tiên",
      "Trạng thái",
      "Hình thức thanh toán",
      "Ngày đặt (VN)",
      "Ngày thanh toán (VN)",
      "Tiền đã trả (VND)",
      "Tiền hoàn xác nhận (VND)",
      "Ghi chú",
      "Mã tài khoản Shopee",
      "Tài khoản Shopee",
      "Thẻ / nguồn thanh toán",
    ],
  ];
  for (const o of orders)
    rows.push([
      o.code,
      o.shop,
      o.title,
      STATUS[o.status],
      methodLabel(o.method),
      displayDate(o.createdAt),
      displayDate(o.paidAt),
      o.paid,
      o.refunded,
      o.refunded === null ? "Chưa có dữ liệu xác nhận tiền hoàn" : "",
      o.accountId ?? "",
      o.accountLabel ?? "",
      o.paymentDetail || "Chưa xác định",
    ]);
  return "\ufeff" + rows.map((row) => row.map(cell).join(";")).join("\r\n");
}
