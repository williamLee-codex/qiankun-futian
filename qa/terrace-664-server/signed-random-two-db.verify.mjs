import assert from "node:assert/strict";
import {createHash,generateKeyPairSync} from "node:crypto";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {makeClosedTerraceCoreProvider}=await import(pathToFileURL(process.env.LOCAL_CORE_PROVIDER_MODULE).href);
import {makeClosedTerraceFarmProvider} from "../../artifacts/api-server/src/lib/farm-v2-terrace-random-provider.candidate.mjs";
const {makeTerraceRandomReceiptSigner,makeTerraceRandomReceiptVerifier}=await import(pathToFileURL(process.env.LOCAL_RANDOM_CORE_SIGNATURE_MODULE).href);
import {makeTerraceRandomReceiptSigner as makeFarmSigner,makeTerraceRandomReceiptVerifier as makeFarmVerifier} from "../../artifacts/api-server/src/lib/farm-v2-terrace-random-receipt-signature.mjs";

const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const farm=new PGlite(), core=new PGlite();
// Core inputs come from the exact ab7256a1 candidate; do not duplicate
// the Core SQL or write ephemeral keys into the Farm repository.
const expectedCore={
 "core-native.sql":"1edb0343b4bdd632cdff13cf0772e092691416720fef8bf3f55bfaadb62f5f3e",
 "core-capacity-review.sql":"8d6f6199681114d7ae177ac8b7c7786489376c8e0745a74be40dce13a99dc8fa",
 "core-platform-0022.sql":"9f25cbe86eb2397a79f85aee53b504f0cbe539aadfea48eda3e8df9bf6da3585"
};
const read=name=>{
 if(name==="farm-fixture-source.mjs")return readFileSync(new URL("./full/native/handoff/team-create/verify-random-dual-db-seat-diff.pglite.mjs",import.meta.url),"utf8");
 if(Object.hasOwn(expectedCore,name)){
  const x=readFileSync(process.env.LOCAL_RANDOM_CORE_FIXTURE_DIR+"/"+name,"utf8");
  assert.equal(createHash("sha256").update(x).digest("hex"),expectedCore[name]);
  return x;
 }
 return readFileSync(new URL("../../docs/sql/candidates/"+name,import.meta.url),"utf8");
};
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,captain,member,team,op,attempt,actor2,op2,attempt2]=[1,2,3,4,5,6,11,12,13].map(id);
const week="2026-12-21", term="2026-12-21 00:00:00Z";
const base=read("farm-fixture-source.mjs").match(/await db\.exec\(\x60([\s\S]+?)\x60\)/)[1];
const setup=base.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k])).replace("request_id text,lane smallint);",
 "request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));");
const table=read("core-platform-0022.sql").match(/CREATE TABLE IF NOT EXISTS public\.platform_friendships \([\s\S]+?\n\);/)[0];
const digest=k=>createHash("sha256").update(k.export({type:"spki",format:"der"})).digest("hex");
const keys=Object.fromEntries(["core","farm"].map(side=>[side,generateKeyPairSync("ed25519")]));
const pins={channel:"local-isolated-random-proof-only",peers:{core:"local-core",farm:"local-farm"},
 keys:{core:digest(keys.core.publicKey),farm:digest(keys.farm.publicKey)}};
const coreSign=makeTerraceRandomReceiptSigner({...keys.core,pins,side:"core"});
const farmSign=makeFarmSigner({...keys.farm,pins,side:"farm"});
const coreVerify=makeTerraceRandomReceiptVerifier({publicKey:keys.farm.publicKey,pins,side:"core"});
const farmVerify=makeFarmVerifier({publicKey:keys.core.publicKey,pins,side:"farm"});
const expiredFarmVerify=makeFarmVerifier({publicKey:keys.core.publicKey,pins,side:"farm",clock:()=>Date.now()+16000});
const nativeState=async x=>(await farm.query(
 "select (select count(*)::int from farm_v2_terrace.team_seats_v1 where occupant_id=$2) n,(select state from farm_v2_terrace.random_recovery_v1 where operation_id=$1) state",
 [x.operationId,x.actorId])).rows[0];
const edgeCount=async()=>(await core.query("select count(*)::int n from public.platform_friendships")).rows[0].n;
const scope=(actorId,operationId,attemptId)=>({actorId,operationId,attemptId,captainId:captain,teamId:team,week,captainSeatedAt:term,requestId:"match-"+operationId});
let coreExec=0, farmExec=0;
const corePort=makeClosedTerraceCoreProvider({enabled:()=>true,readVerifiedFarmReceipt:coreVerify,
 query:(statement,args)=>{coreExec++; return core.query(statement,args);}});
const farmPort=makeClosedTerraceFarmProvider({enabled:()=>true,readVerifiedCoreReceipt:farmVerify,
 withNativeTransaction:run=>farm.transaction(t=>run((statement,args)=>{farmExec++;return t.query(statement,args);}))});
async function reserve(x){
 await farm.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,'POST:/farm/v2/terrace/team/match','OPEN')",[x.attemptId,x.actorId,x.requestId]);
 const {rows:[r]}=await farm.query("select farm_v2_terrace.reserve_random_dual_db_intent_v1($1,$2,$3,$4,$5,$6,$7,$8) x",
  [x.operationId,x.actorId,x.attemptId,x.requestId,x.week,x.teamId,x.captainId,x.captainSeatedAt]);
 assert.equal(r.x.status,"reserved_intent");assert.equal(r.x.receipt,"reserve:"+x.operationId);
 return farmSign({...x,action:"reserve",receipt:r.x.receipt});
}
try{
 await farm.exec(setup);
 await farm.exec("create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text)");
 await farm.exec("set farm_v2.terrace_random_admission_install='reviewed-candidate';set farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate';set farm_v2.terrace_random_refuse_release_install='reviewed-candidate'");
 for(const path of ["0015_farm_v2_terrace_random_recovery","farm-terrace-random-dual-db-admission",
  "farm-terrace-native-random-confirmed-admit","farm-terrace-native-random-refuse-release"])await farm.exec(read(path+".candidate.sql"));
 await farm.exec("update farm_v2_terrace.random_dual_db_admission_gate_v1 set enabled=true");
 await core.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create table auth.users(id uuid primary key);${table}
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';
 create table public.farm_v2_player_state(user_id text primary key,warehouse_state jsonb);
 create function public.farm_v2_friend_capacity(uuid) returns int language sql security definer as 'select 30';
 -- Capacity is only a dependency fixture here. The approved Red Ginseng
 -- function below replaces its same-signature baseline; no capacity case is rerun.
 create function public.farm_v2_assert_friend_capacity(a uuid,b uuid) returns void language plpgsql as $$
 begin
  if exists(select 1 from unnest(array[a,b]) p where
   (select count(*) from public.platform_friendships f where p in(f.user_a_id,f.user_b_id) and f.status='active')>=public.farm_v2_friend_capacity(p))
  then raise exception 'FRIEND_CAPACITY_FULL'; end if;
 end $$;
 set farm_v2.friend_capacity_owner_review='approved-isolated-install';`);
 await core.query("insert into auth.users select x from unnest($1::uuid[]) x",[[actor,actor2,captain]]);
 await core.query("insert into public.farm_v2_player_state select x::text,'{\"seeds\":{},\"crops\":{}}'::jsonb from unnest($1::uuid[]) x",[[actor,actor2,captain]]);
 await core.exec(read("core-capacity-review.sql"));
 await core.exec("set farm_v2.terrace_random_friend_install='reviewed-candidate'");
 await core.exec(read("core-native.sql"));
 await core.exec("update farm_terrace_random_friend.gate set enabled=true");
 const first=scope(actor,op,attempt);
 const reserveProof=await reserve(first);
 const altered=Buffer.from(reserveProof.payload,"base64url").toString("utf8").replace(first.requestId,"forged-request");
 await assert.rejects(corePort(first,"reserve",{...reserveProof,payload:Buffer.from(altered).toString("base64url")}),/CLOSED/);
 await assert.rejects(corePort({...first,teamId:id(99)},"reserve",reserveProof),/CLOSED/);
 assert.equal(coreExec,0);
 const edge=await corePort(first,"reserve",reserveProof);
 assert.equal(edge.status,"created");
 const coreProof=coreSign({...first,action:edge.status,receipt:edge.receipt});
 assert.equal(expiredFarmVerify(coreProof),null);
 const wrongChannel=makeFarmVerifier({publicKey:keys.core.publicKey,pins:{...pins,channel:"wrong-channel"},side:"farm"});
 assert.equal(wrongChannel(coreProof),null);
 const expirationPort=makeClosedTerraceFarmProvider({enabled:()=>true,readVerifiedCoreReceipt:expiredFarmVerify,
  withNativeTransaction:()=>assert.fail("expired proof reached Farm")});
 await assert.rejects(expirationPort(first,"admit",coreProof),/CLOSED/);
 await assert.rejects(farmPort({...first,captainId:id(99)},"admit",coreProof),/CLOSED/);
 assert.equal(farmExec,0);
 const joined=await farmPort(first,"admit",coreProof);
 assert.equal(joined.status,"joined");assert.equal(joined.seat,3);
 assert.equal(joined.receipt,"admit:"+op);
 assert.deepEqual(await farmPort(first,"admit",coreProof),joined);
 const ack=await corePort(first,"admitted",farmSign({...first,action:"admitted",receipt:joined.receipt,coreReceipt:edge.receipt}));
 assert.equal(ack.status,"confirmed");assert.deepEqual(await nativeState(first),{n:1,state:"completed"});
 assert.equal(await edgeCount(),1);
 const second=scope(actor2,op2,attempt2);
 const pending=await corePort(second,"reserve",await reserve(second));
 assert.equal(pending.status,"created");assert.equal(await edgeCount(),2);
 await farm.exec("update farm_v2_terrace.random_opt_in_v1 set enabled=false");
 const refusal=await farmPort(second,"refuse",coreSign({...second,action:pending.status,receipt:pending.receipt}));
 assert.equal(refusal.receipt,"refuse:"+op2+":captain_opted_out");
 const farmRefusalProof=farmSign({...second,action:"refused",receipt:refusal.receipt,coreReceipt:pending.receipt});
 await assert.rejects(corePort(first,"refused",farmRefusalProof),/CLOSED/);
 const reverted=await corePort(second,"refused",farmRefusalProof);
 assert.equal(reverted.status,"reverted");assert.equal(await edgeCount(),1);
 const coreRevertProof=coreSign({...second,action:reverted.status,receipt:reverted.receipt});
 const release=await farmPort(second,"release",coreRevertProof);
 assert.equal(release.status,"released");assert.deepEqual(await farmPort(second,"release",coreRevertProof),release);
 assert.deepEqual(await nativeState(second),{n:0,state:"released"});
 console.log("TERRACE_RANDOM_ED25519_LOCAL_TWO_POSTGRES_DIFF_PASS");
 console.log("exact original operation, real friend + native seat, same receipt, exact compensation and release; tamper/expired/peer and operation mismatch rejected");
}finally{await Promise.all([farm.close(),core.close()]);}
