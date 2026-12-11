export const TABLES = [
  "household", "site_users", "shopee_accounts", "upload_keys",
  "payment_instruments", "account_access", "upload_access",
  "payment_annotations", "sessions", "login_limits",
];
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
export const sortRows = (rows) => [...rows].sort((a,b)=>compare(canonical(a),canonical(b)));
export function canonicalReport(report) {
  return canonical({ ...report,
    accounts: [...report.accounts].sort((a,b)=>compare(a.id,b.id)),
    orders: [...report.orders].sort((a,b)=>compare(a.accountId+":"+a.id,b.accountId+":"+b.id)),
  });
}
