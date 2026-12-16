import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import pg from "../../../lib/db/node_modules/pg/lib/index.js";
import {drizzle} from "drizzle-orm/node-postgres";
import {withFarmAuthority} from "../src/lib/farm-v2-authority";
import {farmV2PlatformFetch} from "../src/lib/farm-v2-platform-fetch";
import {requestFarmV2PlatformSession} from "../src/lib/farm-v2-platform";
import {requireFarmV2LaunchIdentity} from "../src/middlewares/farm-v2-launch-auth";
import {harvestFarmV2Land} from "../src/lib/farm-v2-harvest";
import * as schema from "../../../lib/db/src/schema/farm-v2";
import {createEmptyFarmWarehouse} from "../../qiankun-farm/src/game/v2/warehouseRuntime";
import {createMissionState} from "../../qiankun-farm/src/game/v2/missionRuntime";
const host="ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
let step="guard";
async function run() {
 const e=process.env;
 assert.equal(e.VERCEL_ENV,"preview");
 assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-authorized-neon-proof-20261216");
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
   connectionTimeoutMillis:6500,query_timeout:10000,application_name:"farm_v2_owned_rollback_preview",
   options:"-c lock_timeout=2000 -c statement_timeout=6000 -c idle_in_transaction_session_timeout=25000"});
 const original=globalThis.fetch;
 const origin=e.FARM_V2_AUTHORIZED_PREVIEW_PEER;
 assert(/^https:\/\/farm-v2-test-core-20261216-[a-z0-9]+-williamlee-codexs-projects\.vercel\.app$/.test(origin??""));
 assert(/^[a-f0-9]{64}$/.test(e.FARM_V2_BRIDGE_SHARED_SECRET??""));
 assert(/^[a-f0-9-]{36}$/i.test(e.FARM_V2_TEST_ACTOR_ID??""));
 e.PLATFORM_BASE_URL=origin;
 delete e.FARM_V2_PLATFORM_AUTOMATION_SECRET;
 e.FARM_V2_IDENTITY_CACHE_ENABLED="0";
 e.FARM_V2_MANUAL_HARVEST_0051="1";
 for(const x of ["FARM_V2_LOCAL_COINS_ENABLED","FARM_V2_TALISMAN_ENABLED","FARM_V2_FARMER_SPIRIT_HISTORY","FARM_V2_RANK_EARNINGS_CAPTURE"])delete e[x];
 let credential;
 const actor=e.FARM_V2_TEST_ACTOR_ID;
 const paths=new Set(["/api/replit/farm-v2/preview-fixture","/api/replit/farm-v2/session",
  "/api/replit/farm-v2/identity","/api/replit/farm-v2/authorization"]);
 const counts=async ()=>(await client.query(`select
  (select count(*)::int from public.farm_v2_player_state where user_id=$1) as players,
  (select count(*)::int from public.farm_v2_land where user_id=$1) as lands,
  (select count(*)::int from public.farm_v2_mutation where user_id=$1) as mutations,
  (select count(*)::int from public.farm_v2_authorization_attempt where user_id=$1) as permits`,[actor])).rows[0];
 const empty={players:0,lands:0,mutations:0,permits:0};
 const readIdentity=async(token)=>{
  const res={locals:{},code:null,status(code){this.code=code;return this;},json(){return this;},set(){return this;},get(){return undefined;}};
  let advanced=false;
  await requireFarmV2LaunchIdentity({
   method:"POST",path:"/lands/1/harvest",header:name=>name.toLowerCase()==="authorization"?"Bearer "+token:undefined,
  },res,()=>{advanced=true;});
  return {ok:advanced,actor:res.locals.authenticatedUserId,code:res.code};
 };
 try {
  step="neon_connection";
  await client.connect();
  assert(client.connection.stream.encrypted===true&&client.connection.stream.authorized===true);
  const {rows:[meta]}=await client.query(`SELECT current_database()='neondb' AS db,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolname='farm_v2_runtime' AND
    NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) AS restricted,
    NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname,c.relname) IN (('public','core_wallets'),('public','core_wallet_ledger'),('core','wallets'),('core','wallet_ledger'),('farm_v2_bank','ledger'))
    AND has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')) AS no_wallet`);
  assert(meta?.db===true&&meta.restricted===true&&meta.no_wallet===true);
  assert.deepEqual(await counts(),empty);
  const hops=[];
  globalThis.fetch=(resource,options)=>{
   const url=new URL(resource instanceof Request?resource.url:String(resource));
   assert(url.origin===origin&&paths.has(url.pathname));
   hops.push(url.pathname);
   return original(resource,options);
  };
  step="native_core_launch";
  const source=await farmV2PlatformFetch(new URL("/api/replit/farm-v2/preview-fixture",origin),{
   method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET},
   body:"{}",signal:AbortSignal.timeout(18000),redirect:"error",cache:"no-store"
  });
  if(!source.ok){step="native_core_launch_http_"+source.status;throw Error("Core launch not available");}
  const {launchToken}=await source.json();
  assert.equal(typeof launchToken,"string");
  step="session_exchange";
  const exchange=await requestFarmV2PlatformSession(launchToken,"exchange");
  credential=exchange.sessionToken;
  assert.equal(exchange.userId,actor);
  step="released_identity_gate";
  const identity=await readIdentity(credential);
  assert.equal(identity.ok,true);assert.equal(identity.actor,actor);
  assert(typeof credential==="string"&&/^fvs1\./.test(credential));
  const requestId="qa-"+randomUUID(), now=new Date(), planted=new Date(+now-5*3600000);
  const neverCommit=new Error("deliberate rollback");
  const db=drizzle(client,{schema});
  try {
   await db.transaction(async root=>{
    globalThis.neonQA=root;
    // Existing authority lifecycle and harvest share the same native rollback sandbox.
    globalThis.neonQAClient={query:(...args)=>client.query(...args),on:(...args)=>client.on(...args),
      removeListener:(...args)=>client.removeListener(...args),release:(broken)=>{if(broken)globalThis.neonQAPoolRetired=true;}};
    step="fixture";
    await client.query(`insert into public.farm_v2_player_state
      (user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
      values($1,$2,'{}',$3,$4,'{}','{}')`,[actor,new Date(+now-1000),createEmptyFarmWarehouse(),createMissionState(+now)]);
    await client.query(`insert into public.farm_v2_land
      (user_id,land_id,access_active,lifecycle,planted_quantity,planted_at,matures_at,version)
      values($1,1,true,'MATURE',3,$2,$3,7)`,[actor,planted,new Date(+now-1000)]);
    step="authorized_harvest";
    const run=()=>withFarmAuthority({userId:actor,launchToken:credential,requestId,action:"HARVEST:1"},
      ()=>harvestFarmV2Land({userId:actor,requestId,landId:1,now}));
    const one=await run();
    assert.equal(one.creditedQuantity,18);
    step="authorized_replay";
    const two=await run();
    assert.deepEqual(JSON.parse(JSON.stringify(one)),JSON.parse(JSON.stringify(two)));
    step="native_receipt";
    const {rows:[record]}=await client.query(`select
      (warehouse_state->'crops'->>'1')::int as stock,
      (select count(*)::int from public.farm_v2_mutation where user_id=$1 and request_id=$2 and transaction_state='COMPLETED') as receipts,
      (select count(*)::int from public.farm_v2_authorization_attempt where user_id=$1 and request_id=$2 and state='SETTLED' and core_settled_at is not null) as settled
      from public.farm_v2_player_state where user_id=$1`,[actor,requestId]);
    assert.deepEqual(record,{stock:18,receipts:1,settled:2});
    assert.notEqual(globalThis.neonQAPoolRetired,true);
    assert.equal(hops.filter(path=>path.endsWith("/authorization")).length,4);
    throw neverCommit;
   });
   throw Error("unexpected commit");
  } catch(err) {if(err!==neverCommit)throw err;}
  step="neon_rollback";
  assert.deepEqual(await counts(),empty);
  step="revoke";
  const answer=await requestFarmV2PlatformSession(credential,"revoke");
  assert.equal(answer.revoked,true);
  const replay=await readIdentity(credential);
  credential=undefined;
  assert.equal(replay.ok,false);assert.equal(replay.code,401);
  console.log("FARM_AUTHORIZED_NEON_E2E PASS credit=18 one_receipt=true core_settled=true revoked=true neon_rolled_back=true");
 } finally {
  if(credential)await requestFarmV2PlatformSession(credential,"revoke").catch(()=>{});
  delete globalThis.neonQA;delete globalThis.neonQAClient;delete globalThis.neonQAPoolRetired;
  globalThis.fetch=original;await client.end().catch(()=>{});
 }
}
run().catch(err=>{
 const code=err?.cause?.code??err?.code;
 console.log("FARM_AUTHORIZED_NEON_E2E FAIL stage="+step+(/^[0-9A-Z]{5}$/.test(code??"")?" sqlstate="+code:""));
 process.exitCode=1;
});
