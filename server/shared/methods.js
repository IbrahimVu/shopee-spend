export const METHODS = Object.freeze([
  { id: "card", label: "Thẻ ngân hàng", color: "#ee6b46" },
  { id: "wallet", label: "ShopeePay", color: "#35897e" },
  { id: "paylater", label: "SPayLater", color: "#7f6cc5" },
  { id: "cod", label: "Thanh toán khi nhận hàng", color: "#cc9743" },
  { id: "bank", label: "Chuyển khoản ngân hàng", color: "#5c85be" },
  { id: "other", label: "Khác", color: "#697b8a" },
  { id: "unknown", label: "Chưa xác định", color: "#a4a6ad" },
]);
export const STATUS = Object.freeze({
  completed: "Hoàn thành",
  cancelled: "Đã hủy",
  shipping: "Đang vận chuyển",
  pending: "Chờ thanh toán",
  returned: "Trả hàng / hoàn tiền",
  other: "Chưa rõ trạng thái",
});
export function fold(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}
export function classifyMethod(value) {
  if (typeof value !== "string" || !value.trim()) return "unknown";
  const text = fold(value).replace(/[_-]+/g, " ");
  if (/spay\s?later|shopee\s?pay\s?later/.test(text)) return "paylater";
  if (
    /shopee\s?pay|air\s?pay/.test(text) &&
    /credit|debit|visa|master\s?card|the tin dung|the ghi no|the ngan hang/.test(
      text,
    )
  )
    return "unknown";
  if (/shopee\s?pay|air\s?pay/.test(text)) return "wallet";
  if (
    /\bcod\b|cash on delivery|thanh toan khi nhan|tien mat khi nhan/.test(text)
  )
    return "cod";
  if (
    /credit|debit|visa|master\s?card|jcb|amex|\batm\b|\bcard\b|the tin dung|the ghi no|the ngan hang|the noi dia|the quoc te|napas/.test(
      text,
    )
  )
    return "card";
  if (/bank transfer|chuyen khoan/.test(text)) return "bank";
  if (/^\d+$|^label\b|^payment\b/.test(text)) return "unknown";
  return "other";
}
export function methodLabel(id) {
  return METHODS.find((m) => m.id === id)?.label ?? "Chưa xác định";
}
