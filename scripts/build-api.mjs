import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
await mkdir("supabase/functions/shopee-api/dist", { recursive: true });
await build({
  entryPoints: ["supabase/functions/shopee-api/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  external: ["npm:postgres@3.4.7"],
  outfile: "supabase/functions/shopee-api/dist/index.ts",
  legalComments: "none",
});
console.log(
  "Built self-contained Supabase API; Postgres and Storage remain server-only.",
);
