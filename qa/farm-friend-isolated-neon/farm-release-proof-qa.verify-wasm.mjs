import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
const artifactRoot=new URL("../../artifacts/",import.meta.url).href;
// The game package uses bundler-style project imports; only resolve missing
// relative extensionless source specifiers within this project's artifacts.
const hook=registerHooks({resolve(specifier,context,next){
 try{return next(specifier,context);}
 catch(error){
   if(error.code!=="ERR_MODULE_NOT_FOUND"||!context.parentURL?.startsWith(artifactRoot)||
      !specifier.startsWith(".")||!new URL(specifier,context.parentURL).href.startsWith(artifactRoot)||
      /\.[a-z]{1,4}$/i.test(specifier))throw error;
   return next(specifier+".ts",context);
 }
}});
const {calculateFriendAssets,createFriendAssetPatch}=await import("../../artifacts/api-server/src/lib/farm-v2-friend-asset-plan.ts");
const {createFriendInteractionState}=await import("../../artifacts/qiankun-farm/src/game/v2/friendInteractionRuntime.ts");
hook.deregister();
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const pg=new PGlite();
const source=p=>readFile(new URL(p,import.meta.url),"utf8");
const sha=s=>createHash("sha256").update(s).digest("hex");
try{
 const schema=await source("../farm-friend-acceptance-db/schema-owner-only.sql");
 await pg.exec(schema.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
 await pg.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable as 'select true'");
 const ownerSchema=await source("./farm-owner-bootstrap.sql"); await pg.exec(ownerSchema.slice(ownerSchema.indexOf("CREATE TABLE public.farm_v2_player_state"),ownerSchema.indexOf("CREATE TABLE public.farm_v2_mutation")));
 const journal=await source("../farm-friend-hosted-readiness/candidate-journal.review.sql");
 await pg.exec(journal.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
 await pg.exec("create or replace function farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() returns boolean language sql stable as 'select current_user = ''postgres'''");
 await pg.exec("create role farm_v2_qa_friend_runtime nologin noinherit; create role farm_v2_qa_friend_verifier nologin noinherit");
 await pg.exec(await source("./farm-journal-issuer.review.sql"));
 await pg.exec(await source("./farm-journal-issuer-deadline.review.sql"));
 await pg.exec(await source("./farm-child-receipt-gateway.review.sql"));
 const {generateKeyPairSync,sign,randomUUID}=await import("node:crypto");
 const {makeProductionHeldVerifier}=await import("../../artifacts/api-server/src/lib/farm-friend-release-held-verifier.mjs");
 const {recoverProductionFriendPair}=await import("../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs");
 const paths=["farm-friend-held-receipt-fence.candidate.sql","farm-friend-held-exact-end.candidate.sql","farm-friend-production-runtime.candidate.sql"];
 const markers=["farm_v2.friend_asset_fence_install","farm_v2.friend_batch_end_install","farm_v2.friend_batch_runtime_install"];
 await pg.exec(await source("./farm-register-child.review.sql"));
 // Install unchanged old transaction only for its existing deferred receipt guard;
 // never call its old hold or economic route in this new proof.
 await pg.exec(await source("./farm-asset-transaction.review.sql"));
 for(let i=0;i<paths.length;i++){
  await pg.exec("set "+markers[i]+"='reviewed-candidate'");
  await pg.exec(await source("../../docs/sql/candidates/"+paths[i]));
 }
 await pg.exec("set farm_v2.friend_release_qa_install='reviewed-candidate'");
 await pg.exec(await source("./farm-release-proof-qa-bridge.review.sql"));
 await pg.exec(await source("./farm-release-proof-qa-asset.review.sql"));
 const one=async(q,a=[])=>(await pg.query(q,a)).rows[0].out;
 assert.equal(await one("select not enabled as out from farm_v2_friend_batch_release.activation"),true);
 assert.equal(await one("select not has_function_privilege('farm_v2_qa_friend_runtime','farm_v2_friend_batch_release.record_verified_hold(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint,bigint)','EXECUTE') and not has_function_privilege('farm_v2_qa_friend_verifier','farm_v2_friend_batch_release.fence_for_exact_end(uuid)','EXECUTE') as out"),true);
 // Local-only fixture owner opens the exact release gate after proving it default-closed.
 await pg.exec("create role farm_v2_qa_friend_operator login noinherit; grant usage on schema farm_v2_friend_batch_release to farm_v2_qa_friend_operator; grant execute on function farm_v2_friend_batch_release.fence_for_exact_end(uuid),farm_v2_friend_batch_release.record_exact_end(uuid,uuid,text) to farm_v2_qa_friend_operator");
 const marker="55777777-aaaa-4aaa-8777-222222222222",actor="55111111-aaaa-4aaa-8111-111111111111",
  parent="55444444-aaaa-4aaa-8444-222222222222",target="55222222-aaaa-4aaa-8222-111111111111",other="55333333-aaaa-4aaa-8333-111111111111";
 const left="55777777-aaaa-4aaa-8777-111111111111",right="55888888-aaaa-4aaa-8888-111111111111";
 const expiry=Date.now()+90000,secret="A".repeat(43);
 const day=Number(await one("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) out"));
 const childId=t=>{const hex=sha(JSON.stringify(["farm.v2.assist.all.v1",actor,parent,t]));return hex.slice(0,8)+"-"+hex.slice(8,12)+"-4"+hex.slice(13,16)+"-8"+hex.slice(17,20)+"-"+hex.slice(20,32);};
 const id="farm-assist-all:"+day+":"+childId(target);
 const farmDeployment="dpl_0123456789abcdefghijklmnopq",coreDeployment="dpl_abcdefghijklmnopqrstuvwxyzZ",farmSource="a".repeat(40),coreSource="b".repeat(40);
 const {privateKey,publicKey}=generateKeyPairSync("ed25519"),keyId=createHash("sha256").update(publicKey.export({format:"der",type:"spki"})).digest("hex");
 await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
  marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",
  "farm-receipt-qa.vercel.app","core-receipt-qa.vercel.app",farmDeployment,coreDeployment,farmSource,coreSource,expiry]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values ($1,$2,$3,true)",[marker,actor,target]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values($1,$2)",[marker,keyId]);
 // Pre-existing approved plan is a fixture here, not a repeat of 30/50 roster proof.
 const plan={actorId:actor,requestId:parent,kind:"ASSIST",dayStart:day,targets:[target,...Array.from({length:29},()=>randomUUID())].map(t=>({targetId:t,requestId:childId(t)}))};
 await pg.query("insert into farm_v2_friend_candidate_journal_v1.batches(marker,actor,request_id,kind,plan) values($1,$2,$3,'ASSIST',$4::jsonb)",[marker,actor,parent,JSON.stringify(plan)]);
 await pg.query("insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) select x, now()-interval '100 days','{}','{\"crops\":{},\"seeds\":{}}','{}','{}','{}' from unnest($1::text[]) as t(x)",[[actor,target,other]]);
 await pg.query("insert into public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) values($1,1,'MATURE',true,10,now()-interval '5 hours',now()-interval '1 hour'),($2,1,'MATURE',true,99,now()-interval '5 hours',now()-interval '1 hour')",[target,other]);
 await pg.exec("alter role farm_v2_qa_friend_runtime login; alter role farm_v2_qa_friend_verifier login; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) out",[sha(secret),marker,actor,parent,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 // Check the exact added runtime catalog query using real fixture ACLs. The
 // pre-existing Neon host/branch checks stay unchanged in app source.
 const catalogSrc=await source("../../artifacts/api-server/src/lib/farm-v2-friend-runtime-catalog.mjs");
 const catalogDelta=catalogSrc.slice(catalogSrc.indexOf("export async function verifyScopedFarmFriendReleaseRuntime"));
 const deltaSql=catalogDelta.match(/pool\.query\(`([\s\S]*?)`\)/)?.[1];
 assert.ok(deltaSql);assert.equal((await pg.query(deltaSql)).rows[0].ready,true);
 const args=[secret,target,day,left,right],reg="select farm_v2_friend_candidate_journal_v1.register_release_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) out";
 assert.equal(await one(reg,args),false,"closed release gate issues no permit");
 await pg.exec("set session authorization postgres");
 assert.equal(await one("select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1",[id]),0);
 await pg.exec("update farm_v2_friend_batch_release.activation set enabled=true; set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await one(reg,args),true);
 assert.equal(await one(reg,args),false,"same exact permit pair never recreated");
 const call="select farm_v2_friend_candidate_journal_v1.release_asset_tx($1,$2,$3,$4,$5,$6,$7::jsonb) out";
 assert.equal(await one(call,[...args,"f".repeat(64),null]),null,"no new witness, no asset transaction");
 await pg.exec("set session authorization postgres");
 assert.equal(await one("select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1",[id]),2);
 assert.equal(await one("select count(*)::int out from farm_v2_friend_batch_release.pairs where operation=$1 and target_operation=$2",[left,right]),1);
 assert.equal(await one("select count(*)::int out from public.farm_v2_mutation where request_id=$1",[id]),0);
 const pins={keyId,coreDeployment,coreSource,farmDeployment,farmSource};
 const pair={actorId:actor,targetId:target,parentId:parent,requestId:id,kind:"ASSIST",dayStart:day,operationId:left,targetOperationId:right};
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 const witnessed=makeProductionHeldVerifier({pins,publicKey,storeVerifiedHold:async h=>{
  const saved=await one("select farm_v2_friend_candidate_journal_v1.record_release_hold($1,$2::jsonb,$3,$4,$5) out",[sha(secret),JSON.stringify(h),h.heldDigest,h.verifiedAtMs,h.expiresAtMs]);
  return saved===true?{...h,persisted:true}:null;
 }});
 const issuedAt=Date.now(),claim={...pair,...pins,domain:"farm-friend-roster-held-release-v1",requiredMembers:30,effectivePaidCrystals:0,targetPaidCrystals:0,issuedAt,expiresAt:issuedAt+14000};
 const envelope=c=>{const p=Buffer.from(JSON.stringify(c));return {payload:p.toString("base64url"),signature:sign(null,p,privateKey).toString("base64url")};};
 assert.equal(await witnessed(pair,envelope({...claim,domain:"phg1"})),null);
 assert.equal(await witnessed(pair,envelope({...claim,coreSource:"c".repeat(40)})),null);
 const h=await witnessed(pair,envelope(claim));assert.equal(h?.persisted,true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime; begin");
 assert.equal(await one(call,[...args,"f".repeat(64),null]),null,"wrong digest never opens asset snapshot");
 const snapshot=await one(call,[...args,h.heldDigest,null]);assert.equal(snapshot.lands.length,1);
 const current=Date.now(),rows=snapshot.lands.map(g=>({userId:g.user_id,landId:g.land_id,lifecycle:g.lifecycle,accessActive:g.access_active,plantedQuantity:g.planted_quantity,plantedAt:new Date(g.planted_at),maturesAt:new Date(g.matures_at),version:g.version}));
 const game={kind:"ASSIST",rows,oneClick:true,landId:0,targetId:target,now:current,actorQualification:0,targetQualification:0,dailyLimit:30,targetFarmerActive:false,actorPetState:snapshot.actor.pets,targetPetState:snapshot.target.pets,actorWarehouse:snapshot.actor.warehouse,ownerWarehouse:snapshot.target.warehouse,ownerFirstFarmEnteredAt:new Date(snapshot.target.entered),interactionState:createFriendInteractionState(current),revisedSpiritRules:false,random:()=>0.99};
 const result={oneClick:true,successful:true,landIds:[1]};
 assert.deepEqual(await one(call,[...args,h.heldDigest,JSON.stringify(createFriendAssetPatch(calculateFriendAssets(game),game))]),result);
 await pg.exec("commit; set session authorization postgres");
 assert.deepEqual(await one("select jsonb_build_object('actor',(select warehouse_state->'crops' from public.farm_v2_player_state where user_id=$1),'owner',(select warehouse_state->'crops' from public.farm_v2_player_state where user_id=$2),'land',(select planted_quantity from public.farm_v2_land where user_id=$2 and land_id=1),'other',(select planted_quantity from public.farm_v2_land where user_id=$3 and land_id=1),'receipts',(select count(*) from public.farm_v2_mutation where request_id=$4)) out",[actor,target,other,id]),{actor:{"1":1},owner:{"1":10},land:0,other:99,receipts:1});
 assert.equal(await one("select count(*)::int out from public.farm_v2_friend_batch_candidate_hold_v1"),0,"old phg1 hold table never written");
 // Local differential: real Farm operator SQL, synthetic exact Core acknowledgement
 // only for testing the recover helper's lost-response control flow. Not hosted/dual-DB evidence.
 await pg.exec("set session authorization farm_v2_qa_friend_operator");
 let attempts=0;const sources={verifyOperatorRuntime:async()=>true,audit:async()=>{},farm:pg,core:{query:async()=>{attempts++;if(attempts===1)throw Error("lost Core response");return {rows:[{ack:{...pair,settled:true}}]};}}};
 const recovery={operationId:left,caseId:"qa-release-delta",operator:"local-fixture",evidence:"real native Farm exact receipt"};
 await assert.rejects(recoverProductionFriendPair(recovery,sources),/lost Core response/);
 assert.deepEqual(await recoverProductionFriendPair(recovery,sources),{settled:true,outcome:"COMMITTED",receipt:result});
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const replay=await one("select farm_v2_friend_candidate_journal_v1.read_committed_child($1,$2,$3) out",[secret,target,day]);
 assert.equal(replay.coreSettled,true);assert.deepEqual(replay.receipt,result);
 assert.equal(await one(call,[...args,h.heldDigest,null]),null);
 // Lost BEGIN: mirrored release pair is the exact original old QA pair;
 // no hold, mutation or new permit can be invented during recovery. The
 // independent Core escrow reply is synthetic local evidence only.
 const parent2=randomUUID(),left2=randomUUID(),right2=randomUUID(),secret2="B".repeat(43);
 const child2=t=>{const hex=sha(JSON.stringify(["farm.v2.assist.all.v1",actor,parent2,t]));return hex.slice(0,8)+"-"+hex.slice(8,12)+"-4"+hex.slice(13,16)+"-8"+hex.slice(17,20)+"-"+hex.slice(20,32);};
 const id2="farm-assist-all:"+day+":"+child2(target);
 const plan2={...plan,requestId:parent2,targets:plan.targets.map(t=>({targetId:t.targetId,requestId:child2(t.targetId)}))};
 await pg.exec("set session authorization postgres");
 await pg.query("insert into farm_v2_friend_candidate_journal_v1.batches(marker,actor,request_id,kind,plan) values($1,$2,$3,'ASSIST',$4::jsonb)",[marker,actor,parent2,JSON.stringify(plan2)]);
 await pg.exec("grant execute on function farm_v2_friend_batch_release.fence_lost_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint), farm_v2_friend_batch_release.record_lost_begin_end(uuid,uuid,text) to farm_v2_qa_friend_operator; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) out",[sha(secret2),marker,actor,parent2,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await one(reg,[secret2,target,day,left2,right2]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_operator");
 const pair2={...pair,parentId:parent2,requestId:id2,operationId:left2,targetOperationId:right2};
 const issued2=Date.now(),claim2={...pair2,...pins,domain:"farm-friend-roster-held-recovery-v1",requiredMembers:30,issuedAt:issued2,expiresAt:issued2+14000};
 const escrow={...pair2,...envelope(claim2),expiresAt:claim2.expiresAt};
 const lostSources={...sources,lostBegin:{pins,publicKey},core:{query:async sql=>sql.includes("read_exact_friend_batch_begin_recovery")?{rows:[{escrow}]}:{rows:[{ack:{...pair2,settled:true}}]}}};
 assert.deepEqual(await recoverProductionFriendPair({...recovery,operationId:left2},lostSources),{settled:true,outcome:"NO_WRITE",receipt:null});
 await pg.exec("set session authorization postgres");
 assert.equal(await one("select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1 and state='FENCED' and core_settled_at is not null",[id2]),2);
 assert.equal(await one("select count(*)::int out from public.farm_v2_mutation where request_id=$1",[id2]),0);

 console.log("FARM_RELEASE_QA_DIFFERENTIAL_PASS (local only: new signature, exact original pair, real atomic asset receipt, lost response and lost BEGIN exact Farm End; synthetic Core ACK/escrow)");
}finally{await pg.close()}
