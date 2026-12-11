import { fromPages } from "./frontend-config.js";
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export async function hash(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export function randomToken() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
function equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length)
    return false;
  let result = 0;
  for (let i = 0; i < a.length; i++)
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
export async function tokenMatches(token, expectedHash) {
  return (
    typeof token === "string" &&
    token.length >= 32 &&
    token.length <= 128 &&
    equal(await hash(token), expectedHash)
  );
}
async function derive(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const value = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(salt),
      iterations: 100000,
    },
    key,
    256,
  );
  return [...new Uint8Array(value)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export async function passwordRecord(password) {
  const salt = randomToken();
  return `${salt}:${await derive(password, salt)}`;
}
export async function passwordMatches(password, record) {
  if (
    typeof password !== "string" ||
    password.length > 256 ||
    typeof record !== "string"
  )
    return false;
  const [salt, value] = record.split(":");
  return salt && value ? equal(await derive(password, salt), value) : false;
}
export function assertPassword(value, min = 8) {
  if (typeof value !== "string" || value.length < min || value.length > 256)
    throw new HttpError(400, `Mật khẩu phải có từ ${min} đến 256 ký tự.`);
}
export function assertOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (
    !origin ||
    (![new URL(request.url).origin, env.SITE_ORIGIN].includes(origin) &&
      !fromPages(request))
  )
    throw new HttpError(403, "Nguồn yêu cầu không hợp lệ.");
}
export async function sessionFor(request, env, requiredRole) {
  const bearer = request.headers.get("Authorization");
  const raw = fromPages(request)
    ? bearer?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    : request.headers
        .get("Cookie")
        ?.split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith("__Host-shopee-session="))
        ?.slice("__Host-shopee-session=".length);
  if (!raw || raw.length > 128)
    throw new HttpError(401, "Vui lòng đăng nhập bằng mật khẩu của trang.");
  const session = await env.DB.prepare(
    "SELECT s.role,s.expires_at,s.user_id,u.role AS user_role,u.active,u.name,u.username FROM sessions s LEFT JOIN site_users u ON u.id=s.user_id WHERE s.token_hash = ?",
  )
    .bind(await hash(raw))
    .first();
  if (!session || session.expires_at <= Date.now())
    throw new HttpError(401, "Phiên đăng nhập đã hết hạn.");
  let role = session.role,
    legacy = false;
  if (session.user_id) {
    if (
      session.active !== 1 ||
      !["member", "family"].includes(session.user_role)
    )
      throw new HttpError(401, "Tài khoản đăng nhập đã bị khóa.");
    role = session.user_role;
  } else if (role !== "owner") {
    const old = await env.DB.prepare(
      "SELECT legacy_viewer_enabled FROM household WHERE id=1",
    ).first();
    if (!old?.legacy_viewer_enabled)
      throw new HttpError(
        401,
        "Mật khẩu xem chung đã được tắt. Hãy dùng tài khoản riêng.",
      );
    legacy = true;
  }
  if (requiredRole === "owner" && role !== "owner")
    throw new HttpError(403, "Chỉ quản trị mới được thực hiện thao tác này.");
  return {
    role,
    legacy,
    userId: session.user_id ?? null,
    name: session.name || (role === "owner" ? "Quản trị" : "Tài khoản xem cũ"),
    username: session.username || (role === "owner" ? "admin" : "giadinh-cu"),
    tokenHash: await hash(raw),
  };
}
export async function createSession(env, role, userId = null) {
  const token = randomToken();
  const seconds = role === "owner" ? 43200 : 604800;
  const expiresAt = Date.now() + seconds * 1000;
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, role, expires_at, user_id) VALUES (?, ?, ?, ?)",
  )
    .bind(
      await hash(token),
      role === "owner" ? "owner" : "viewer",
      expiresAt,
      userId,
    )
    .run();
  return { token, expiresAt, seconds };
}
export async function issueSession(env, role, userId = null) {
  const { token, seconds } = await createSession(env, role, userId);
  return `__Host-shopee-session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
}
export const EXPIRE_COOKIE =
  "__Host-shopee-session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
