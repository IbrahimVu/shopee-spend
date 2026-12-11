import { HttpError } from "./auth.js";
export const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; form-action 'self'",
  "X-Frame-Options": "SAMEORIGIN",
};
export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...extra,
    },
  });
}
export function redirect(path) {
  return new Response(null, {
    status: 303,
    headers: { ...SECURITY_HEADERS, Location: path },
  });
}
export async function bodyJson(request, max = 8192) {
  if (
    !/^application\/json(?:;|$)/i.test(
      request.headers.get("Content-Type") || "",
    )
  )
    throw new HttpError(415, "Chỉ nhận nội dung JSON.");
  if (!request.body) throw new HttpError(400, "Thiếu nội dung yêu cầu.");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new HttpError(413, "Dữ liệu gửi lên quá lớn.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    const value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value;
  } catch {
    throw new HttpError(400, "Nội dung JSON không hợp lệ.");
  }
}
export function uploadCors(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  if (
    !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) &&
    ![new URL(request.url).origin, env.SITE_ORIGIN].includes(origin)
  )
    throw new HttpError(403, "Không cho phép nguồn cập nhật này.");
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}
