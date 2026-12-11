export function normalizeEdgeRequest(request) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/(?:functions\/v1\/)?shopee-api(?=\/|$)/);
  if (match) url.pathname = url.pathname.slice(match[0].length) || "/";
  const headers = new Headers(request.headers);
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  headers.delete("CF-Connecting-IP");
  if (forwarded) headers.set("CF-Connecting-IP", forwarded);
  return new Request(url, {
    method: request.method,
    headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    signal: request.signal,
    duplex: "half",
  });
}
