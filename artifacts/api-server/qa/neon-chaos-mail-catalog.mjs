import assert from "node:assert/strict";
import pg from "../../../lib/db/node_modules/pg/lib/index.js";
const host="ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
let step="guard";
async function run() {
 const e=process.env;
 assert.equal(e.VERCEL_ENV,"preview");
 assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-chaos-mail-preflight-20261216");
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
   connectionTimeoutMillis:6500,query_timeout:10000,application_name:"farm_v2_chaos_mail_catalog_preview",
   options:"-c default_transaction_read_only=on -c lock_timeout=2000 -c statement_timeout=6000 -c idle_in_transaction_session_timeout=10000"});

 try {
  step="connection";
  await client.connect();
  assert(client.connection.stream.encrypted===true&&client.connection.stream.authorized===true);
  step="verified_readonly";
  const {rows:[meta]}=await client.query("select current_database()='neondb' as db,current_user='farm_v2_runtime' as role,current_setting('transaction_read_only')='on' as readonly");
  assert(meta.db && meta.role && meta.readonly);
  step="catalog";
  // Catalog only: never read wallet/mail rows, invoke inspected routines, or run SQL migrations.
  const sql=`WITH required_table(ns,name) AS (VALUES
 ('core','mail_messages'),('core','mail_attachments'),('core','mail_asset_catalog'),
 ('core','users'),('core','wallets'),('core','wallet_ledgers'),
 ('farm_v2_rewards','chaos_crystal_cycle'),('farm_v2_rewards','chaos_crystal_inbox_config'),
 ('farm_v2_rewards','ordinary_chaos_inbox_config'),
 ('public','farm_v2_player_state'),('public','farm_v2_land')
), required_function(ns,name,args) AS (VALUES
 ('core','inbox_enqueue','uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz'),
 ('public','inbox_action','text,uuid'),
 ('public','farm_v2_effective_paid_crystals','uuid'),
 ('public','farm_v2_resolve_verified_wallet_owner','text'),
 ('farm_v2_rewards','earth_pot_voucher_quantity','uuid'),
 ('farm_v2_rewards','inbox_grant','uuid,uuid,text,integer'),
 ('farm_v2_rewards','settle_chaos_crystal','text,boolean'),
 ('farm_v2_rewards','sweep_ordinary_chaos_inbox','integer'),
 ('farm_v2_rewards','sweep_chaos_crystal_inbox','integer')
), tables AS (
 SELECT r.ns||'.'||r.name AS key, EXISTS(
  SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname=r.ns AND c.relname=r.name AND c.relkind IN ('r','p')
 ) AS present FROM required_table r
), functions AS (
 SELECT r.ns||'.'||r.name AS key, p.oid IS NOT NULL AS present,
  CASE WHEN p.oid IS NOT NULL THEN has_function_privilege(current_user,p.oid,'EXECUTE') END AS runtime_exec
 FROM required_function r LEFT JOIN pg_namespace n ON n.nspname=r.ns
 LEFT JOIN pg_proc p ON p.pronamespace=n.oid AND p.proname=r.name AND p.prokind='f'
  AND replace(replace(oidvectortypes(p.proargtypes),'timestamp with time zone','timestamptz'),' ','')=r.args
)
SELECT json_build_object(
 'tables',(SELECT json_object_agg(key,present ORDER BY key) FROM tables),
 'routines',(SELECT json_object_agg(key,json_build_object('present',present,'runtimeExec',runtime_exec) ORDER BY key) FROM functions),
 'coreMailPresent',(SELECT bool_and(present) FROM tables WHERE key IN ('core.mail_messages','core.mail_attachments','core.mail_asset_catalog')),
 'runtimeCanCreateInCore',coalesce((SELECT has_schema_privilege(current_user,oid,'CREATE') FROM pg_namespace WHERE nspname='core'),false)
) AS report`;
  const {rows:[{report}]}=await client.query(sql);
  assert.equal(typeof report.coreMailPresent,"boolean");
  console.log("FARM_NEON_CHAOS_MAIL_CATALOG "+JSON.stringify(report));
 } finally {await client.end().catch(()=>{});}
}
run().catch(err=>{
 const code=err?.cause?.code??err?.code;
 const schema=String(err?.message??"").match(/^permission denied for schema ([a-z][a-z0-9_]{0,60})$/)?.[1];
 console.log("FARM_NEON_CHAOS_MAIL_CATALOG_FAIL stage="+step+(/^[0-9A-Z]{5}$/.test(code??"")?" sqlstate="+code:"")+(schema?" schema="+schema:""));
 process.exitCode=1;
});
