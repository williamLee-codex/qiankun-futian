import {createServer} from "node:http";

import {makeTerraceRandomFarmHttp} from "../../artifacts/api-server/src/lib/farm-v2-terrace-random-provider-http.candidate.mjs";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync} from "node:crypto";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {makeTerraceRandomCoreHttp}=await import(pathToFileURL(process.env.LOCAL_RANDOM_CORE_HTTP_MODULE).href);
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

 // Local fixture authenticates the HTTP peer. It does not emulate Vercel OIDC.
 const authorize=(request)=>request.headers.get("x-local-peer");
 const coreHttp=makeTerraceRandomCoreHttp({enabled:()=>true,pins,...keys.core,peerPublicKey:keys.farm.publicKey,authorizePeer:authorize,
  query:(statement,args)=>{coreExec++;return core.query(statement,args)}});
 const farmHttp=makeTerraceRandomFarmHttp({enabled:()=>true,pins,...keys.farm,peerPublicKey:keys.core.publicKey,authorizePeer:authorize,
  readReservation:async opId=>opId===op?first:null,
  withNativeTransaction:run=>farm.transaction(t=>run((statement,args)=>{farmExec++;return t.query(statement,args)}))});
 const server=createServer(async(req,res)=>{
  const chunks=[]; for await(const c of req)chunks.push(c);
  const request=new Request("http://localhost"+req.url,{method:req.method,headers:req.headers,body:Buffer.concat(chunks)});
  const next=await (req.url==="/core"?coreHttp(request):req.url==="/farm"?farmHttp(request,"admit"):makeTerraceRandomCoreHttp()(request));
  res.writeHead(next.status,Object.fromEntries(next.headers));res.end(await next.text());
 });
 await new Promise((ok,fail)=>{server.on("error",fail);server.listen(0,"127.0.0.1",ok)});
 try{
  const send=(path,body,peer)=>fetch("http://127.0.0.1:"+server.address().port+path,{method:"POST",
    headers:{"content-type":"application/json",...(peer?{"x-local-peer":peer}:{})},body:JSON.stringify(body)});
  assert.equal((await send("/closed",reserveProof,"local-farm")).status,404);
  assert.equal((await send("/core",reserveProof,"local-core")).status,404);
  assert.equal((await send("/core",{...reserveProof,payload:reserveProof.payload+"A"},"local-farm")).status,404);
  assert.equal(coreExec,0);
  const edge=await send("/core",reserveProof,"local-farm");assert.equal(edge.status,200);
  const coreProof=await edge.json();assert.equal(farmVerify(coreProof).status,"created");
  assert.equal((await send("/farm",coreProof,"local-farm")).status,404);
  assert.equal(farmExec,0);
  const seat=await send("/farm",coreProof,"local-core");assert.equal(seat.status,200);
  const farmProof=await seat.json();assert.equal(coreVerify(farmProof).receipt,"admit:"+op);
  const ack=await send("/core",farmProof,"local-farm");assert.equal(ack.status,200);
  assert.equal(farmVerify(await ack.json()).status,"confirmed");
  assert.deepEqual(await nativeState(first),{n:1,state:"completed"});assert.equal(await edgeCount(),1);
  console.log("TERRACE_RANDOM_LOCAL_HTTP_NATIVE_SIGNED_DIFF_PASS");
 }finally{await new Promise(ok=>server.close(ok))}
}finally{await Promise.all([farm.close(),core.close()]);}
