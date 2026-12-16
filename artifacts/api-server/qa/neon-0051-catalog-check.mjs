import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import pg from "../../../lib/db/node_modules/pg/lib/index.js";
const host="ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
let step="guard";
async function run() {
 const e=process.env;
 assert.equal(e.VERCEL_ENV,"preview");
 assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-neon-contract-20261216");
 if(e.VERCEL_PROJECT_ID) assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");
 assert.equal(e.FARM_V2_ENTRY_ENABLED,"0");
 assert.equal(e.FARM_V2_ATOMIC_POT_ENABLED,"0");
 assert.equal(e.FARM_DB_CONNECTION_MODE,"direct");
 assert.equal(e.FARM_V2_PREVIEW_DB_HOST,host);
 const u=new URL(e.DATABASE_URL);
 assert(["postgres:","postgresql:"].includes(u.protocol)&&u.hostname===host&&u.pathname==="/neondb"&&u.username==="farm_v2_runtime"&&u.password&&!u.hash&&(!u.port||u.port==="5432"));
 assert([...u.searchParams.keys()].every(k=>["sslmode","channel_binding"].includes(k)));
 assert.equal(u.searchParams.getAll("sslmode").length,1);
 assert(["require","verify-full"].includes(u.searchParams.get("sslmode")));
 const bound=u.searchParams.getAll("channel_binding");
 assert(bound.length===0||(bound.length===1&&bound[0]==="require"));
 u.search="";
 const client=new pg.Client({connectionString:u.href,ssl:{rejectUnauthorized:true},enableChannelBinding:bound.length===1,
   connectionTimeoutMillis:6500,query_timeout:10000,application_name:"farm_v2_catalog_preview",
   options:"-c default_transaction_read_only=on -c lock_timeout=2000 -c statement_timeout=6000 -c idle_in_transaction_session_timeout=10000"});

 try {
  step="connection";
  await client.connect();
  assert(client.connection.stream.encrypted===true&&client.connection.stream.authorized===true);
  step="verified_readonly";
  const {rows:[meta]}=await client.query("select current_database()='neondb' as db,current_user='farm_v2_runtime' as role,current_setting('transaction_read_only')='on' as readonly");
  assert(meta.db && meta.role && meta.readonly);
  step="catalog";
  const original=readFileSync(new URL("../../../qa/backend-rebuild/neon-preflight/0051-catalog.sql",import.meta.url),"utf8");
  // Resolve catalog OIDs without needing USAGE on optional schemas.
  // Never invoke the inspected procedure, or grant privilege for this check.
  const catalogOid=signature=>"(SELECT p0.oid FROM pg_proc p0 JOIN pg_namespace n0 ON n0.oid=p0.pronamespace "+
    "WHERE p0.prokind='f' AND n0.nspname||'.'||p0.proname||'('||replace(oidvectortypes(p0.proargtypes),' ','')||')' = "+signature+")";
  const script=original.replaceAll("to_regprocedure(f.signature)",catalogOid("f.signature"))
    .replaceAll("to_regprocedure(signature)",catalogOid("signature"));
  assert.notEqual(script,original);
  const result=await client.query(script);
  const row=result.flatMap(q=>q.rows??[]).find(x=>typeof x.jsonb_build_object==="string");
  assert(row);
  const report=JSON.parse(row.jsonb_build_object);
  assert.equal(report.scope,"catalog_only_0051_sampled_contract");
  const base=Object.fromEntries(Object.entries(report.baseline_0051).map(([k,v])=>[k,v.columns_and_pk&&v.runtime_acl&&v.private_acl&&v.runtime_is_separate_owner]));
  const sets={};
  for(const {feature,status} of Object.values(report.flagged_0051_capabilities)) {
   sets[feature]??={}; sets[feature][status]=(sets[feature][status]??0)+1;
  }
  const staged=Object.fromEntries(Object.entries(report.staged_only_not_release_prerequisites.schemas_present));
  const protectedStorage=Object.fromEntries(Object.entries(report.protected_storage_metadata).map(([k,v])=>[k,Boolean(v.present)]));
  console.log("FARM_NEON_0051_CATALOG "+JSON.stringify({base,sets,staged,protectedStorage,runtimeRestricted:report.runtime_role_restricted}));
 } finally {await client.end().catch(()=>{});}
}
run().catch(err=>{
 const code=err?.cause?.code??err?.code;
 const schema=String(err?.message??"").match(/^permission denied for schema ([a-z][a-z0-9_]{0,60})$/)?.[1];
 console.log("FARM_NEON_0051_CATALOG_FAIL stage="+step+(/^[0-9A-Z]{5}$/.test(code??"")?" sqlstate="+code:"")+(schema?" schema="+schema:""));
 process.exitCode=1;
});
