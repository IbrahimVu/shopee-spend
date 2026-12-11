import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
const base = "https://rnuuisskshsvbhjmkael.supabase.co/functions/v1/shopee-api";
test("Pages preserves the Supabase function prefix on every API request", async () => {
  let code = await readFile("web/client.js", "utf8");
  code = code
    .replace(/^import[^;]+;/m, "")
    .replace(/export \{[^}]*\};/g, "")
    .replace(/export /g, "")
    .replaceAll(
      "import.meta.url",
      JSON.stringify("https://ibrahimvu.github.io/shopee-spend/client.js"),
    );
  let called;
  const context = {
    PAGES_MODE: true,
    API_ORIGIN: base,
    PUBLIC_SITE_URL: "https://ibrahimvu.github.io/shopee-spend/",
    URL,
    Headers,
    window: { addEventListener() {} },
    sessionStorage: {
      getItem() {
        return null;
      },
      removeItem() {},
    },
    fetch: async (url, options) => {
      called = { url: String(url), options };
      return new Response("{}");
    },
  };
  vm.runInNewContext(code + "\nglobalThis.api=apiFetch;", context);
  await context.api("/api/health");
  assert.equal(called.url, base + "/api/health");
  assert.equal(called.options.credentials, "omit");
  assert.equal(called.options.redirect, "error");
});
