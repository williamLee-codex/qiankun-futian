import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {createRequire,registerHooks} from "node:module";
import {resolve,dirname} from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
assert(process.env.FRIEND_E2E_FIXTURE==="in-memory-rollback"&&process.env.PGLITE_ENTRY&&process.env.REPO_DEPS);
const base=fileURLToPath(new URL("../../",import.meta.url));
const deps=createRequire(resolve(process.env.REPO_DEPS,"package.json"));
const ts=deps("typescript");
registerHooks({resolve:(specifier,context,next)=>specifier==="@electric-sql/pglite"
 ? {shortCircuit:true,url:pathToFileURL(process.env.PGLITE_ENTRY.replace(/\.js$/,".cjs")).href,format:"commonjs"} : next(specifier,context)});
const {drizzle}=deps("drizzle-orm/pglite");
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_ENTRY).href);
const engine=new PGlite(),modules=new Map();
const sqlFile=p=>readFileSync(resolve(base,p),"utf8");
let linked;
function load(f){
 if(!existsSync(f))f=existsSync(f+".ts")?f+".ts":resolve(f,"index.ts");
 if(f.endsWith(".json"))return JSON.parse(readFileSync(f,"utf8"));
 if(modules.has(f))return modules.get(f).exports;
 const m={exports:{}};modules.set(f,m);
 const js=ts.transpileModule(readFileSync(f,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,
 module:ts.ModuleKind.CommonJS,esModuleInterop:true,resolveJsonModule:true}}).outputText;
 const req=x=>{
   if(x==="@workspace/db"){
    if(!linked)throw Error("fixture DB not initialized");
    return linked;
   }
   if(x.startsWith("."))return load(resolve(dirname(f),x));
   return deps(x);
 };
 new Function("require","module","exports",js)(req,m,m.exports);
 return m.exports;
}
const lib=n=>load(resolve(base,"artifacts/api-server/src/lib",n+".ts"));
const game=n=>load(resolve(base,"artifacts/qiankun-farm/src/game/v2",n+".ts"));
const phases=["fresh","entered"];
const ownerScript=sqlFile("qa/farm-friend-candidate-e2e-fixture/designated-owner-preflight.sql");
const a=randomUUID(),b=randomUUID(),c=randomUUID(),m=randomUUID();
const actorIds=[a,b,c];
const fs="a".repeat(40),cs="b".repeat(40),kid="d".repeat(64);
let before;
try{
 // No connection string or auth shadow: all work is wasm/in-memory.
 await engine.exec("create role anon;create role authenticated;create role farm_v2_runtime;");
 for(const p of [
 "lib/db/migrations/0001_farm_v2_authority_reconciliation.sql","lib/db/migrations/0002_farm_v2_game_baseline.sql",
 "qa/farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql",
 "deploy/farm-v2-api/migrations/farm-friend-batch-pair-candidate-v1-up.sql",
 "deploy/farm-v2-api/migrations/farm-friend-batch-held-owner-sink-v1-up.sql",
 ])await engine.exec(sqlFile(p));
 before=async(client=engine)=> (await client.query(`select
 (select count(*)::int from public.farm_v2_player_state) players,
 (select count(*)::int from public.farm_v2_land) lands,(select count(*)::int from public.farm_v2_mutation) receipts,
 (select count(*)::int from public.farm_v2_friend_batch_candidate_scope_v1) markers,
 (select count(*)::int from public.farm_v2_friend_batch_candidate_hold_v1) holds`)).rows[0];
 const empty={players:0,lands:0,receipts:0,markers:0,holds:0};
 assert.deepEqual(await before(),empty);
 const schema=load(resolve(base,"lib/db/src/schema/farm-v2.ts"));
 const normal=drizzle(engine,{schema});
 const identity=(await engine.query("select current_database() d,current_user u,session_user su,inet_server_addr() is null no_socket")).rows[0];
 assert.equal(identity.no_socket,true);
 await assert.rejects(engine.exec(ownerScript),/FARM_FRIEND_E2E_NATIVE_TARGET_UNVERIFIED/);
 const localGuard=ownerScript.replace("current_database()<>'neondb'","inet_server_addr() IS NOT NULL")
   .replace("current_user<>'neondb_owner'","current_user<>session_user")
   .replace("session_user<>'neondb_owner'","current_database()<>'"+identity.d+"'")
   .replace("OR NOT public.farm_v2_friend_batch_candidate_native_target_v1()","");
 assert.notEqual(localGuard,ownerScript);
 const stop=Error("FIXTURE_END_ROLLBACK");
 let socketReads=0;
 // Real nested Drizzle transactions/savepoints all use this one local DB.
 await assert.rejects(normal.transaction(async current=>{
  const native=current.session.client;
  const offlinePool={query:()=>{socketReads++;throw Error("unexpected external dependency");}};
  linked={...schema,db:current,pool:offlinePool,createDatabaseConnection:()=>({db:current,pool:offlinePool})};
  const scopeData=await native.query("select least(floor(extract(epoch from clock_timestamp())*1000)+300000,public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())+86400000) n");
  const until=scopeData.rows[0].n;
  const params={marker:m,actor:a,target_a:b,target_b:c,phase:phases[0],
   console:"cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb",
   farm_deployment:"dpl_farmFixture",core_deployment:"dpl_coreFixture",farm_source:fs,core_source:cs,core_kid:kid};
  for(const [k,v] of Object.entries(params))await native.query("select set_config($1,$2,true)",["farm_v2.friend_e2e_"+k,v]);
  await native.query(`insert into public.farm_v2_friend_batch_candidate_scope_v1 values($1,
 'prj_yHLoOaazys2QKouxgRwWox4czYRy','env_ipzMyDtOnvju28ePF9cVmgfgchoZ','prj_0hL06cdlv0cUn60xaEjjWDinuEw0','env_0ynBqxdAfE95jcjJxxEDaJBQaEn7',
 'farm-pair-fixture.vercel.app','core-pair-fixture.vercel.app',$2,$3,$4,$5,$6,true)`,[m,params.farm_deployment,params.core_deployment,fs,cs,until]);
  for(const target of [b,c])await native.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values($1,$2,$3,true)",[m,a,target]);
  await native.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values($1,$2)",[m,kid]);
  await native.exec(localGuard);
  await assert.rejects(current.transaction(async()=>{
   await native.query("update public.farm_v2_friend_batch_candidate_scope_v1 set valid_until_ms=1 where marker=$1",[m]);
   await native.exec(localGuard);
  }),/FARM_FRIEND_E2E_BINDING_UNVERIFIED/);
  await assert.rejects(current.transaction(async()=>{
   await native.query("select set_config('farm_v2.friend_e2e_farm_source',$1,true)",["c".repeat(40)]);
   await native.exec(localGuard);
  }),/FARM_FRIEND_E2E_BINDING_UNVERIFIED/);
  assert.equal((await native.query("select has_function_privilege('farm_v2_runtime','public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)','EXECUTE') as allowed")).rows[0].allowed,false);
  const {ensureFarmV2PlayerInitialized}=lib("farm-v2-init");
  const {sowFarmV2Land}=lib("farm-v2-sow");
  const {harvestFarmV2Land}=lib("farm-v2-harvest");
  const {unlockCoinLand}=game("accessRuntime");
  const {projectCoreCoinLands}=game("coinLandProjection");
  const {createInitialLandEntities}=game("landRuntime");
  const codecs=lib("farm-v2-json-codecs");
  const chart=Date.now(), plantAt=chart-8*3600000, enteredAt=plantAt-60000;
  for(const userId of actorIds){
   const snapshot=await ensureFarmV2PlayerInitialized({userId,now:enteredAt});
   assert.deepEqual(snapshot.lands.map(x=>x.landId),[1,2,3,4,5,6]);
   assert.ok(snapshot.lands.every(x=>x.plantedQuantity===0));
  }
  await native.query("select set_config('farm_v2.friend_e2e_phase',$1,true)",[phases[1]]);
  await native.exec(localGuard);
  // Controlled disposable resources only; this is not a wallet settlement
  // fixture. BORROW requires field 2; exercise original entitlement projector
  // with explicitly synthetic budget, never write Core value/entitlements.
  for(const userId of actorIds){
   const s=(await native.query("select access_state,warehouse_state from public.farm_v2_player_state where user_id=$1",[userId])).rows[0];
   const wh=s.warehouse_state;
   wh.seeds[1]=20;
   if(userId!==a){
    const unlocked=unlockCoinLand({access:codecs.decodeFarmAccessState(s.access_state),landId:2,coinBalance:88,now:plantAt-1});
    assert.equal(unlocked.coinsSpent,88);
    const beforeAccess=codecs.decodeFarmAccessState(s.access_state);
    const projected=projectCoreCoinLands(beforeAccess,createInitialLandEntities(beforeAccess.accessActive),[
     {landId:2,historicallyUnlocked:true,accessActive:true,firstUnlockedAt:unlocked.access.firstUnlockedAt[2]},
     {landId:3,historicallyUnlocked:false,accessActive:false,firstUnlockedAt:null},
    ]);
    const land2=projected.lands.find(l=>l.landId===2);
    await native.query("update public.farm_v2_player_state set access_state=$2::jsonb where user_id=$1",[userId,JSON.stringify(codecs.encodeFarmAccessState(projected.access))]);
    await native.query("update public.farm_v2_land set access_active=$2,lifecycle=$3 where user_id=$1 and land_id=2",[userId,land2.accessActive,land2.lifecycle]);
    wh.seeds[2]=10;
   }
   await native.query("update public.farm_v2_player_state set warehouse_state=$2::jsonb where user_id=$1",[userId,JSON.stringify(wh)]);
   for(const landId of userId===a?[1]:[1,2]){
    const seeded=await sowFarmV2Land({userId,landId,requestId:randomUUID(),now:new Date(plantAt)});
    assert.equal(seeded.warehouse.seeds[landId],0);
    assert.ok(seeded.land.maturesAt<chart-3600000);
   }
  }
  const req=randomUUID();
  const harvest=await harvestFarmV2Land({requestId:req,userId:a,landId:1,now:new Date(chart)});
  assert.equal(harvest.warehouse.crops[1],120);
  const replay=await harvestFarmV2Land({requestId:req,userId:a,landId:1,now:new Date(chart)});
  assert.deepEqual(replay,harvest);
  const targets=await native.query("select user_id,land_id,planted_quantity from public.farm_v2_land where user_id in ($1,$2) and planted_quantity>0 order by user_id,land_id",[b,c]);
  assert.deepEqual(targets.rows.map(x=>x.planted_quantity),[20,10,20,10]);
  assert.deepEqual(await before(native),{players:3,lands:18,receipts:6,markers:1,holds:0});
  assert.equal(socketReads,0);
  throw stop;
 }),error=>error===stop);
 assert.deepEqual(await before(),empty);
 console.log("PASS rollback: strict native preflight, 3 maintained first entries, 5 real sows, 120 harvest/replay, only 2 asset targets, no forged hold or residual records");
}catch(e){console.error(e.message,e.where??e.stack?.split("\n")[1]);process.exitCode=1;}
finally{await engine.close();}
