import { readFile, writeFile } from "node:fs/promises";
import { createHash, createHmac } from "node:crypto";
export const PROJECT_REF = "rnuuisskshsvbhjmkael";
export const API_BASE = `https://${PROJECT_REF}.supabase.co/functions/v1/shopee-api`;
export const SOURCE_BASE =
  "https://shopee-spend-family-d561.angel-of-lif-3584.chatgpt.site";
export const migrationToken = (token) =>
  createHmac("sha256", token)
    .update(`shopee-spend:migrate:${PROJECT_REF}`)
    .digest("base64url");
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
export const sqlJson = (value) =>
  "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
export function managementClient(token, { request = fetch } = {}) {
  if (!token)
    throw new Error(
      "SUPABASE_ACCESS_TOKEN is missing; add it in repository Actions secrets",
    );
  return async (path, { method = "GET", body } = {}) => {
    const response = await request(
      `https://api.supabase.com/v1/projects/${PROJECT_REF}${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(120000),
      },
    );
    if (!response.ok)
      throw new Error(
        `Supabase management request failed: HTTP ${response.status}`,
      );
    if (response.status === 204) return null;
    return response.json();
  };
}
export async function prepare({
  token = process.env.SUPABASE_ACCESS_TOKEN,
  request = fetch,
} = {}) {
  const manage = managementClient(token, { request });
  const project = await manage("");
  if (project.id !== PROJECT_REF)
    throw new Error("Supabase project identity mismatch");
  const query = async (sql) =>
    manage("/database/query", { method: "POST", body: { query: sql } });
  const existing = await query(
    "SELECT to_regclass('shopee_private.household') IS NOT NULL AS present",
  );
  if (existing[0]?.present) {
    const rows = await query(
      "SELECT COUNT(*)::integer AS n FROM shopee_private.household",
    );
    if (rows[0]?.n > 0) {
      const marked = await query(
        "SELECT to_regclass('shopee_private.migration_manifest') IS NOT NULL AS present",
      );
      if (!marked[0]?.present)
        throw new Error(
          "Target already contains application data; refusing to overwrite it",
        );
      const manifest = await query(
        "SELECT id FROM shopee_private.migration_manifest WHERE id=1",
      );
      if (!manifest.length)
        throw new Error(
          "Target already contains untracked application data; refusing to overwrite it",
        );
    }
  }
  await query(
    await readFile(
      "supabase/migrations/202612110001_shopee_private.sql",
      "utf8",
    ),
  );
  const storage = await query(
    "SELECT public FROM storage.buckets WHERE id='shopee-spend-private'",
  );
  if (storage[0]?.public !== false)
    throw new Error("Snapshot bucket must be private");
  return {
    projectRef: PROJECT_REF,
    apiBase: API_BASE,
    migrationTokenHash: digest(migrationToken(token)),
    expiresAt: Date.now() + 30 * 60000,
    phase: "prepared",
  };
}
export async function writePlan(token = process.env.SUPABASE_ACCESS_TOKEN) {
  const response = await fetch(API_BASE + "/api/health", {
    signal: AbortSignal.timeout(30000),
  });
  const health = await response.json();
  if (!response.ok || health.protocol !== 3)
    throw new Error("Supabase API health check failed");
  const plan = {
    projectRef: PROJECT_REF,
    apiBase: API_BASE,
    migrationTokenHash: digest(migrationToken(token)),
    expiresAt: Date.now() + 30 * 60000,
    phase: "prepared",
    initialized: health.initialized,
  };
  await writeFile("migration-plan.json", JSON.stringify(plan, null, 2));
  console.log("MIGRATION_PLAN=" + JSON.stringify(plan));
  return plan;
}
if (process.argv[1]?.endsWith("supabase-manage.mjs")) {
  const phase = process.argv[2] || "prepare";
  try {
    if (phase === "prepare") {
      const plan = await prepare();
      console.log("Supabase private schema ready for " + plan.projectRef);
    } else if (phase === "plan") await writePlan();
    else throw new Error("Unsupported migration phase");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
