import { fold } from "./methods.js";
export function safePaymentDetail(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(
      /(?:\d[ -]?){5,}/g,
      (part) => `****${part.replace(/\D/g, "").slice(-4)}`,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}
export function paymentDetailFrom(payment, method) {
  if (!payment || typeof payment !== "object") return "";
  const card = payment.card_info ?? payment.card;
  if (method === "card" && card && typeof card === "object") {
    const number = card.last4 ?? card.last_four_digits ?? card.card_number;
    const digits =
      typeof number === "string" || typeof number === "number"
        ? String(number).replace(/\D/g, "")
        : "";
    if (digits.length >= 4)
      return safePaymentDetail(
        `${card.card_brand ?? card.brand ?? "Thẻ"} •••• ${digits.slice(-4)}`,
      );
  }
  const name = payment.payment_channel_name?.text;
  if (typeof name !== "string" || /^(label_|payment_)/i.test(name)) return "";
  const text = fold(name);
  // Generic Visa/COD/wallet labels do not identify a particular funding source.
  if (method === "card" && !/(?:\*|•|x){2,}\s*\d{4}|\b\d{4}\b/i.test(name))
    return "";
  if (
    ["wallet", "paylater", "bank"].includes(method) &&
    /^(vi\s*)?(shopeepay|airpay|spaylater|chuyen khoan ngan hang|bank transfer)\s*$/.test(
      text,
    )
  )
    return "";
  if (["unknown", "cod"].includes(method)) return "";
  return safePaymentDetail(name);
}
export function instrumentKey(order) {
  if (order.paymentInstrumentId) return `manual:${order.paymentInstrumentId}`;
  return `${order.accountId ?? "local"}:${order.method}:${order.paymentDetail ? "api:" + fold(order.paymentDetail) : "unknown"}`;
}
