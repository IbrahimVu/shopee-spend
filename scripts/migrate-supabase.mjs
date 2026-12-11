import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { PROJECT_REF, API_BASE, SOURCE_BASE, migrationToken, digest, sqlJson, managementClient } from "./supabase-manage.mjs";
import { TABLES, canonical, canonicalReport, sortRows } from "./migration-format.mjs";
const PAGES_ORIGIN = "https://ibrahimvu.github.io";
const BUCKET = "shopee-spend-private";
export const mask = (value) => { if (process.env.GITHUB_ACTIONS === "true") console.log("::add-mask::" + value); };
export function validateManifest(m) {
  if (m?.version !== 1 || m.projectRef !== PROJECT_REF ||
      !m.tables || Object.keys(m.tables).sort().join() !== [...TABLES].sort().join() ||
      TABLES.some((t)=>!Array.isArray(m.tables[t])) || m.tables.household.length !== 1 ||
      !Array.isArray(m.objects) || !Array.isArray(m.reports)) throw new Error("Source migration manifest is invalid");
  if (m.digest !== digest(canonical({tables:m.tables,objects:m.objects,reports:m.reports}))) throw new Error("Source manifest checksum mismatch");
  for (const object of m.objects) {
    if (!/^[A-Za-z0-9/_.-]{1,512}$/.test(object.key) || object.key.split("/").some((p)=>["", ".", ".."].includes(p)) ||
      !/^[a-f0-9]{64}$/.test(object.sha256) || !Number.isSafeInteger(object.bytes) || object.bytes < 1) throw new Error("Invalid snapshot manifest entry");
  }
  const keys = new Set(m.objects.map((o)=>o.key));
  if (keys.size !== m.objects.length || [...m.tables.household,...m.tables.shopee_accounts].some((r)=>r.current_key && !keys.has(r.current_key))) throw new Error("Source snapshot references are incomplete");
  const ids=m.tables.shopee_accounts.filter((a)=>a.active===1).map((a)=>a.id).sort();
  if (canonical(m.reports.map((r)=>r.accountId).sort()) !== canonical(ids) || m.reports.some((r)=>!/^[a-f0-9]{64}$/.test(r.sha256) || !Number.isSafeInteger(r.orders) || r.orders<0)) throw new Error("Source report verification entries are incomplete");
  return m;
}
export function importSql(m) {
  validateManifest(m);
  const nonempty = TABLES.map((t)=>`EXISTS(SELECT 1 FROM shopee_private.${t})`).join(" OR ");
  return "BEGIN; LOCK TABLE " + TABLES.map((t)=>"shopee_private."+t).join(",") + " IN ACCESS EXCLUSIVE MODE; " +
    `DO $$ BEGIN IF ${nonempty} OR EXISTS(SELECT 1 FROM shopee_private.migration_manifest) THEN RAISE EXCEPTION 'Target application data is not empty'; END IF; END $$; ` +
    TABLES.filter((t)=>m.tables[t].length).map((t)=>`INSERT INTO shopee_private.${t} SELECT * FROM jsonb_populate_recordset(NULL::shopee_private.${t},${sqlJson(m.tables[t])});`).join("\n") +
    `INSERT INTO shopee_private.migration_manifest(id,digest,imported_at,counts) VALUES(1,'${m.digest}',${Date.now()},${sqlJson(Object.fromEntries(TABLES.map((t)=>[t,m.tables[t].length])))}); COMMIT;`;
}
export async function migrate({ token = process.env.SUPABASE_ACCESS_TOKEN, request = fetch } = {}) {
  const manage = managementClient(token,{request});
  const raw = migrationToken(token); mask(raw);
  const query = (sql)=>manage("/database/query",{method:"POST",body:{query:sql}});
  const source = async (path) => {
    const r = await request(SOURCE_BASE+path,{headers:{"X-Migration-Token":raw},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(60000)});
    if (!r.ok) throw new Error(`Protected source export failed: HTTP ${r.status}`);
    return r;
  };
  const m = validateManifest(await (await source("/api/migration/manifest")).json());
  const existing = await query("SELECT digest FROM shopee_private.migration_manifest WHERE id=1");
  if (existing.length && existing[0].digest !== m.digest) throw new Error("Target contains a different migration; refusing to overwrite");
  if (!existing.length) {
    const counts = await query(TABLES.map((t)=>`SELECT COUNT(*)::integer AS n FROM shopee_private.${t}`).join(" UNION ALL "));
    if (counts.some((r)=>r.n > 0)) throw new Error("Target already contains untracked application data; refusing to overwrite");
  }
  const keys = await manage("/api-keys?reveal=true");
  const serviceKey = keys.find((k)=>k.name === "service_role")?.api_key || keys.find((k)=>k.type === "secret")?.api_key;
  if (!serviceKey) throw new Error("A server API key is required to transfer private snapshots");
  mask(serviceKey);
  const storage = (key,options={})=>request(`https://${PROJECT_REF}.supabase.co/storage/v1/object/${BUCKET}/`+key.split("/").map(encodeURIComponent).join("/"),{
    ...options,headers:{apikey:serviceKey,Authorization:"Bearer "+serviceKey,...options.headers},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(60000),
  });
  const objectMatches = async (r,object) => {
    if (!r.ok) return false;
    const bytes = Buffer.from(await r.arrayBuffer());
    return bytes.length === object.bytes && digest(bytes) === object.sha256;
  };
  for (const object of m.objects) {
    const before = await storage(object.key);
    if (before.ok) {
      if (!(await objectMatches(before,object))) throw new Error("Target snapshot already exists with different bytes");
      continue;
    }
    const error = await before.json().catch(()=>({}));
    if (!(before.status === 404 || (before.status === 400 && String(error.statusCode) === "404"))) throw new Error(`Private snapshot check failed: HTTP ${before.status}`);
    const bytes = Buffer.from(await (await source("/api/migration/object?key="+encodeURIComponent(object.key))).arrayBuffer());
    if (bytes.length !== object.bytes || digest(bytes) !== object.sha256) throw new Error("Source snapshot changed during export");
    const written = await storage(object.key,{method:"POST",headers:{"Content-Type":"application/json","x-upsert":"false"},body:bytes});
    if (!written.ok) throw new Error(`Private snapshot transfer failed: HTTP ${written.status}`);
  }
  const fresh = validateManifest(await (await source("/api/migration/manifest")).json());
  if (fresh.digest !== m.digest) throw new Error("Source changed during migration; target metadata was not imported");
  if (!existing.length) await query(importSql(m));
  for (const table of TABLES) {
    const actual = await query(`SELECT * FROM shopee_private.${table}`);
    if (canonical(sortRows(actual)) !== canonical(sortRows(m.tables[table]))) throw new Error("Imported table verification failed: "+table);
  }
  for (const object of m.objects) if (!(await objectMatches(await storage(object.key),object))) throw new Error("Imported snapshot checksum mismatch");
  const api = (path,session)=>request(API_BASE+path,{headers:{Origin:PAGES_ORIGIN,...(session?{Authorization:"Bearer "+session}:{})},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(60000)});
  const active = m.tables.shopee_accounts.filter((a)=>a.active === 1);
  const tempSessions = [];
  const newSession = async (userId=null) => {
    const value=randomBytes(32).toString("base64url"), hash=digest(value); mask(value);
    await query(`INSERT INTO shopee_private.sessions(token_hash,role,expires_at,user_id) VALUES('${hash}','${userId ? "viewer" : "owner"}',${Date.now()+300000},${userId === null ? "NULL" : "("+sqlJson(userId)+" #>> '{}')"})`);
    tempSessions.push(hash); return value;
  };
  try {
    if ((await api("/api/report")).status !== 401) throw new Error("Anonymous API access was not rejected");
    const owner = await newSession();
    for (const report of m.reports) {
      const r=await api("/api/report?accountIds="+encodeURIComponent(report.accountId),owner);
      if (!r.ok || digest(canonicalReport(await r.json())) !== report.sha256) throw new Error("Report content does not match the source");
    }
    for (const user of m.tables.site_users) {
      const session=await newSession(user.id), response=await api("/api/accounts",session);
      if (user.active !== 1) {
        if (response.status !== 401) throw new Error("Disabled user access was not rejected");
        continue;
      }
      const expected = user.role === "family" ? active.map((a)=>a.id) : active.filter((a)=>m.tables.account_access.some((p)=>p.user_id===user.id && p.account_id===a.id)).map((a)=>a.id);
      if (!response.ok) throw new Error("Imported user session was rejected");
      const actual=(await response.json()).accounts.map((a)=>a.id);
      if (canonical(actual.sort()) !== canonical(expected.sort())) throw new Error("Imported user account permissions do not match");
      if ((await api("/api/admin",session)).status !== 403) throw new Error("Non-owner administration was not rejected");
      const denied = active.find((a)=>!expected.includes(a.id))?.id || "999999999999999999";
      if (!expected.includes(denied) && (await api("/api/report?accountIds="+denied,session)).status !== 403) throw new Error("Cross-account read was not rejected");
    }
  } finally {
    for (const hash of tempSessions) await query(`DELETE FROM shopee_private.sessions WHERE token_hash='${hash}'`);
  }
  const privacy = await query("SELECT (SELECT public FROM storage.buckets WHERE id='shopee-spend-private') AS bucket_public, has_schema_privilege('anon','shopee_private','USAGE') AS anon_access,has_schema_privilege('authenticated','shopee_private','USAGE') AS authenticated_access");
  if (!privacy.length || Object.values(privacy[0]).some((v)=>v!==false)) throw new Error("Private storage/database permissions verification failed");
  const finalSource = validateManifest(await (await source("/api/migration/manifest")).json());
  if (finalSource.digest !== m.digest) throw new Error("Source changed before final verification");
  const summary={projectRef:PROJECT_REF,apiBase:API_BASE,digest:m.digest,counts:Object.fromEntries(TABLES.map((t)=>[t,m.tables[t].length])),snapshots:m.objects.length,orders:m.reports.reduce((n,r)=>n+r.orders,0),reportsVerified:m.reports.length,permissionsVerified:true,privateStorageVerified:true,verifiedAt:Date.now()};
  await writeFile("migration-summary.json",JSON.stringify(summary,null,2));
  console.log("MIGRATION_SUMMARY="+JSON.stringify(summary));
  return summary;
}
if (process.argv[1]?.endsWith("migrate-supabase.mjs")) {
  try { await migrate(); } catch (error) { console.error(error.message); process.exitCode=1; }
}
