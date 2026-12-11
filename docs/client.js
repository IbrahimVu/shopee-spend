import { PAGES_MODE, API_ORIGIN, PUBLIC_SITE_URL } from "./api-config.js";
export { PAGES_MODE };
const base = new URL("./", import.meta.url);
const key = "shopee-spend-pages-session-v1:" + API_ORIGIN;
export const siteUrl = () => PUBLIC_SITE_URL || base.href;
export function pageUrl(page = "report", owner = false) {
  const paths = PAGES_MODE
    ? { login: "index.html", report: "report.html", manage: "manage.html" }
    : { login: "/", report: "/", manage: "/manage" };
  const url = new URL(paths[page] || paths.login, base);
  if (owner) url.searchParams.set("role", "owner");
  return url.href;
}
export function clearSession() {
  if (PAGES_MODE) sessionStorage.removeItem(key);
}
export function saveSession(result) {
  if (!PAGES_MODE) return;
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(result.sessionToken || "") ||
    !Number.isSafeInteger(result.expiresAt) ||
    result.expiresAt <= Date.now()
  )
    throw new Error("Máy chủ chưa hỗ trợ phiên đăng nhập cho website mới.");
  sessionStorage.setItem(
    key,
    JSON.stringify({ token: result.sessionToken, expiresAt: result.expiresAt }),
  );
}
export function hasSession() {
  return Boolean(session());
}
function session() {
  if (!PAGES_MODE) return null;
  try {
    const s = JSON.parse(sessionStorage.getItem(key) || "null");
    if (
      s &&
      /^[A-Za-z0-9_-]{43}$/.test(s.token) &&
      Number.isSafeInteger(s.expiresAt) &&
      s.expiresAt > Date.now()
    )
      return s;
  } catch {}
  clearSession();
  return null;
}
export function apiFetch(path, options = {}) {
  if (!path.startsWith("/api/")) throw new Error("Đường dẫn API không hợp lệ.");
  const headers = new Headers(options.headers);
  if (PAGES_MODE) {
    headers.delete("Authorization");
    const s = session();
    if (s) headers.set("Authorization", "Bearer " + s.token);
  }
  return fetch((API_ORIGIN || location.origin).replace(/\/$/, "") + path, {
    ...options,
    headers,
    credentials: PAGES_MODE ? "omit" : "same-origin",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}

if (PAGES_MODE)
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
