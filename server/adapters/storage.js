export function createPrivateBucket({
  url,
  key,
  bucket = "shopee-spend-private",
  request = fetch,
}) {
  const base = new URL(url).origin;
  const objectPath = (path) => {
    if (
      typeof path !== "string" ||
      !path ||
      path.split("/").some((v) => v === ".." || v === ".")
    )
      throw new Error("Invalid private object path");
    return path.split("/").map(encodeURIComponent).join("/");
  };
  const headers = () => ({ apikey: key, Authorization: `Bearer ${key}` });
  const endpoint = (path) =>
    `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath(path)}`;
  return {
    async get(path) {
      const r = await request(endpoint(path), {
        headers: headers(),
        redirect: "error",
        cache: "no-store",
      });
      if (
        r.status === 404 ||
        (r.status === 400 &&
          (
            await r
              .clone()
              .json()
              .catch(() => ({}))
          ).statusCode === "404")
      )
        return null;
      if (!r.ok) throw new Error("Private storage read failed");
      return { text: () => r.text() };
    },
    async put(path, text, { httpMetadata } = {}) {
      const r = await request(endpoint(path), {
        method: "POST",
        headers: {
          ...headers(),
          "Content-Type": httpMetadata?.contentType || "application/json",
          "x-upsert": "false",
        },
        body: text,
        redirect: "error",
      });
      if (!r.ok) throw new Error("Private storage write failed");
    },
    async delete(path) {
      objectPath(path);
      const r = await request(
        `${base}/storage/v1/object/${encodeURIComponent(bucket)}`,
        {
          method: "DELETE",
          headers: { ...headers(), "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: [path] }),
          redirect: "error",
        },
      );
      if (!r.ok) throw new Error("Private storage delete failed");
    },
  };
}
