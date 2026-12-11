import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { testApi } from "./postgres-fixture.mjs";
import { passwordRecord, passwordMatches } from "../server/worker/auth.js";
import { publicAccount } from "../server/worker/accounts.js";
import { validateSnapshot } from "../server/shared/storage.js";
import { migrate, importSql, validateManifest } from "../scripts/migrate-supabase.mjs";
import { PROJECT_REF, API_BASE, SOURCE_BASE, digest } from "../scripts/supabase-manage.mjs";
import { TABLES, canonical } from "../scripts/migration-format.mjs";
import { canonicalReport } from "../scripts/migration-format.mjs";
const now=Date.now(), card=randomUUID(), member=randomUUID(), family=randomUUID(), disabled=randomUUID(), upload=randomUUID();
async function fixture() {
  const tables=Object.fromEntries(TABLES.map((t)=>[t,[]]));
  const owner=await passwordRecord("owner-imported-test-password");
  tables.household=[{id:1,owner_password:owner,viewer_password:await passwordRecord("viewer-imported-test-password"),upload_hash:digest("legacy-test-update-key"),current_key:"snapshots/42/seed.json",content_hash:null,source_account:"42",synced_at:now,uploaded_at:now,revision:7,initialized_at:now,legacy_viewer_enabled:1}];
  tables.site_users=[{id:member,username:"member",name:"Member",password:await passwordRecord("member-imported-password"),role:"member",active:1,created_at:now},{id:family,username:"family",name:"Family",password:"salt:family-hash",role:"family",active:1,created_at:now},{id:disabled,username:"disabled",name:"Disabled",password:"salt:disabled-hash",role:"member",active:0,created_at:now}];
  tables.upload_keys=[{id:upload,label:"Scoped uploader",token_hash:digest("scoped-test-update-key"),all_accounts:0,active:1,created_at:now}];
  tables.account_access=[{user_id:member,account_id:"42"}];tables.upload_access=[{key_id:upload,account_id:"42"}];
  tables.payment_instruments=[{id:card,name:"Thẻ ABC ••1234",method:"card",active:1}];tables.payment_annotations=[{account_id:"42",order_id:"123",instrument_id:card}];
  tables.sessions=[{token_hash:digest("old-test-session"),role:"owner",expires_at:now+600000,user_id:null}];
  tables.login_limits=[{bucket:"test-hash",attempts:2,expires_at:now+600000}];
  const blobs=new Map(),reports=[];
  for(const id of ["42","84"]) {
    const text=JSON.stringify({version:1,source:"shopee.vn",accountId:id,syncedAt:now,coverage:{complete:true,pages:1,skipped:0},orders:[{id:"123",code:"VN123",shop:"Shop's",title:"Đơn hàng ' và \\ dấu",method:"card",status:"completed",createdAt:now,paidAt:null,paid:id==="42"?77000:120000,refunded:null,currency:"VND",issues:[]}]});
    const key=`snapshots/${id}/seed.json`;blobs.set(key,text);
    const account={id,label:"Shopee "+id,current_key:key,content_hash:digest(text),synced_at:now,uploaded_at:now,order_count:1,revision:7,active:1};
    tables.shopee_accounts.push(account);
    if(id==="42") tables.household[0].content_hash=digest(text);
    const report={version:3,accounts:[publicAccount(account)],skipped:0,orders:validateSnapshot(JSON.parse(text)).orders.map((o)=>({...o,...(id==="42"?{paymentDetail:"Thẻ ABC ••1234",paymentDetailSource:"manual",paymentInstrumentId:card}:{}),accountId:id,accountLabel:account.label}))};
    reports.push({accountId:id,orders:1,sha256:digest(canonicalReport(report))});
  }
  const payload={tables,objects:[...blobs].map(([key,text])=>({key,sha256:digest(text),bytes:Buffer.byteLength(text)})),reports};
  return {manifest:{version:1,projectRef:PROJECT_REF,...payload,digest:digest(canonical(payload))},blobs,owner};
}
test("migration preserves hashes, private snapshots, card assignments and account ACLs and can safely retry",async()=>{
  const target=await testApi(), data=await fixture();
  const connection=await target.sql.reserve();
  const request=async(url,options={})=>{
    if(url.startsWith("https://api.supabase.com/v1/projects/"+PROJECT_REF)) {
      if(url.endsWith("/api-keys?reveal=true")) return Response.json([{name:"service_role",api_key:"server-test-key"}]);
      assert.ok(url.endsWith("/database/query"));
      const sql=JSON.parse(options.body).query;
      return Response.json([...(await connection.unsafe(sql))]);
    }
    if(url.startsWith(SOURCE_BASE)) {
      assert.ok(options.headers["X-Migration-Token"]);
      if(url.endsWith("/manifest")) return Response.json(data.manifest);
      return new Response(data.blobs.get(new URL(url).searchParams.get("key")));
    }
    if(url.includes("/storage/v1/object/")) {
      const key=decodeURIComponent(new URL(url).pathname.split("/shopee-spend-private/")[1]);
      if(options.method==="POST") { assert.equal(options.headers["x-upsert"],"false"); target.objects.set(key,Buffer.from(options.body).toString());return Response.json({ok:true}); }
      return target.objects.has(key)?new Response(target.objects.get(key)):Response.json({statusCode:"404"},{status:400});
    }
    assert.ok(url.startsWith(API_BASE));return target.dispatchFetch(url,options);
  };
  try {
    const summary=await migrate({token:"local-test-pat",request});
    assert.equal(summary.orders,2);assert.equal(summary.permissionsVerified,true);
    const [house]=await target.sql.unsafe("SELECT * FROM shopee_private.household");
    assert.equal(house.owner_password,data.owner);
    assert.equal(await passwordMatches("owner-imported-test-password",house.owner_password),true);
    assert.equal(house.upload_hash,data.manifest.tables.household[0].upload_hash);
    assert.equal(target.objects.get("snapshots/42/seed.json"),data.blobs.get("snapshots/42/seed.json"));
    const [sessions]=await target.sql.unsafe("SELECT COUNT(*)::integer AS n FROM shopee_private.sessions");assert.equal(sessions.n,1);
    assert.equal((await migrate({token:"local-test-pat",request})).digest,summary.digest);
    const [rev]=await target.sql.unsafe("SELECT revision FROM shopee_private.shopee_accounts WHERE id='42'");assert.equal(rev.revision,7);
    await assert.rejects(()=>connection.unsafe(importSql(data.manifest)),/not empty/);
    await connection.unsafe("ROLLBACK");
    const changed=structuredClone(data.manifest);changed.tables.household[0].owner_password="changed";
    changed.digest=digest(canonical({tables:changed.tables,objects:changed.objects,reports:changed.reports}));
    data.manifest=changed;
    await assert.rejects(()=>migrate({token:"local-test-pat",request}),/different migration/);
  } finally { connection.release(); await target.dispose(); }
});
test("an invalid or incomplete source manifest cannot be imported",async()=>{
  const {manifest}=await fixture();
  const damaged=structuredClone(manifest);damaged.objects=[];
  assert.throws(()=>validateManifest(damaged),/checksum/);
  const traversal=structuredClone(manifest);traversal.objects[0].key="../secret";
  traversal.digest=digest(canonical({tables:traversal.tables,objects:traversal.objects,reports:traversal.reports}));
  assert.throws(()=>validateManifest(traversal),/Invalid snapshot/);
});
