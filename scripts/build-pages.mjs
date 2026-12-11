import { mkdir, readdir, readFile, writeFile, cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] || path.join(root, "pages-dist"));
// Only public frontend files and distributable extension packages enter Pages.
const deployment = JSON.parse(
  await readFile(path.join(root, "deployment.json"), "utf8"),
);
const api = deployment.apiBase,
  publicUrl = deployment.siteUrl;
const endpoint = new URL(api);
if (
  endpoint.protocol !== "https:" ||
  endpoint.username ||
  endpoint.password ||
  endpoint.search ||
  endpoint.hash
)
  throw new Error("Invalid public API base");
if (out === root || !path.basename(out).match(/^(?:pages-dist|docs)$/))
  throw new Error("Unsafe Pages output directory");
await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, "core"), { recursive: true });
const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${endpoint.origin}; base-uri 'self'; object-src 'none'; form-action 'self'`;
for (const name of await readdir(path.join(root, "web"))) {
  if (name.startsWith("setup.") || !/\.(?:html|js|css)$/.test(name)) continue;
  let text = await readFile(path.join(root, "web", name), "utf8");
  const outputName =
    name === "login.html"
      ? "index.html"
      : name === "dashboard.html"
        ? "report.html"
        : name;
  if (name.endsWith(".html")) {
    text = text.replace(
      /(src|href)="\/([^"?]*)"/g,
      (_m, attr, value) =>
        `${attr}="${value === "" ? "report.html" : value === "manage" ? "manage.html" : value}"`,
    );
    text = text.replace(
      "</head>",
      `<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${csp}"></head>`,
    );
  }
  await writeFile(path.join(out, outputName), text);
}
for (const name of ["methods.js", "report.js", "csv.js", "instruments.js"])
  await cp(path.join(root, "shared", name), path.join(out, "core", name));
await writeFile(
  path.join(out, "api-config.js"),
  `export const PAGES_MODE = true;\nexport const API_ORIGIN = ${JSON.stringify(api)};\nexport const PUBLIC_SITE_URL = ${JSON.stringify(publicUrl)};\n`,
);
await writeFile(path.join(out, ".nojekyll"), "");
await mkdir(path.join(out, "downloads"), { recursive: true });
for (const entry of await readdir(path.join(root, "downloads"), { withFileTypes: true }))
  if (entry.isFile() && /^ShopeeSpend-(?:CapNhat-Chung|Windows)-v\d+\.\d+\.\d+\.zip$/.test(entry.name))
    await cp(path.join(root, "downloads", entry.name), path.join(out, "downloads", entry.name));
console.log(`Built public Pages frontend at ${out}; existing API: ${api}`);
