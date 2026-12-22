import assert from "node:assert/strict"; import {readFileSync} from "node:fs";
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
const pg=new PGlite(),corePg=new PGlite();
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
  const coreDir=process.env.CORE_QA_SOURCE; const farm=process.env.CORE_NATIVE_SQL_SOURCE;
 const read=p=>readFileSync(p,'utf8');const local=f=>read(coreDir+'/qa/farm-batch-candidate/'+f);
 await corePg.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_qa_core_witness login noinherit;create role farm_v2_friend_release_core_operator login noinherit;
 create schema auth;create schema core;create schema farm_friend_held_transcript_fixture;
 create table auth.users(id uuid primary key,banned_until timestamptz,deleted_at timestamptz);
 create table core.users(auth_user_id uuid primary key,status text,deleted_at timestamptz);
 create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,primary key(user_a_id,user_b_id));
 create table public.farm_v2_paid_operations(id uuid primary key,user_id uuid,state text);
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users a join core.users c on c.auth_user_id=a.id where a.id=$1 and a.deleted_at is null and coalesce(a.banned_until,now())<=now() and c.status=''active'' and c.deleted_at is null)';
 create function public.farm_v2_effective_paid_crystals(uuid) returns int language sql as 'select 0';
 create function public.farm_v2_begin_paid_operation(uuid,uuid,text,text) returns jsonb language sql as 'insert into public.farm_v2_paid_operations values ($2,$1,''OPEN''); select ''{"effectivePaidCrystals":0}''::jsonb';
 create function public.farm_v2_end_paid_operation(uuid,uuid) returns void language sql as 'update public.farm_v2_paid_operations set state=''SETTLED'' where id=$2';
 create table farm_friend_held_transcript_fixture.leases(marker uuid primary key,issuer_origin text,farm_deployment text,core_deployment text,kid text,valid_until_ms bigint);
 create table farm_friend_held_transcript_fixture.approved_target_pairs_v1(marker uuid,actor_id uuid,target_id uuid,primary key(marker,actor_id,target_id));
 create function farm_friend_held_transcript_fixture.witness_exact_target_v1() returns boolean language sql as 'select current_user=''postgres''';
 grant usage on schema farm_friend_held_transcript_fixture to farm_v2_qa_core_witness;`);
 await corePg.exec(read(farm+'/artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql'));
 await corePg.exec("set farm_v2.friend_core_fence_release_install='reviewed-candidate'");
 await corePg.exec(read(farm+'/docs/sql/candidates/core-farm-friend-release-fence.candidate.sql'));
 await corePg.exec(local('scoped-core-witness-scope-reader.review.sql'));
 await corePg.exec("set farm_v2.friend_qa_release_proof_install='reviewed-candidate'");
 await corePg.exec(local('scoped-core-witness-release-proof.review.sql'));
 await corePg.exec('grant execute on function farm_friend_held_transcript_fixture.witness_begin_release_proof_v1(text,text,text,uuid,text,text,text,uuid,uuid,uuid,uuid,text,text,uuid,bigint,text,text,bigint) to farm_v2_qa_core_witness; update farm_core_friend_fence_release.activation set enabled=true');
 await corePg.exec("set farm_v2.friend_batch_end_install='reviewed-candidate'");
 await corePg.exec(read(farm+'/docs/sql/candidates/core-farm-friend-release-end.candidate.sql'));
 await corePg.exec('grant execute on function public.farm_v2_end_friend_batch_release_child(uuid,uuid,uuid,text,text,bigint,uuid,uuid) to farm_v2_friend_release_core_operator');
 const peers=plan.targets.map(t=>t.targetId);
 await corePg.query('insert into auth.users(id) select x from unnest($1::uuid[]) x',[[actor,...peers]]);
 await corePg.query("insert into core.users(auth_user_id,status) select x,'active' from unnest($1::uuid[]) x",[[actor,...peers]]);
 await corePg.query("insert into public.platform_friendships select least($1::uuid,x),greatest($1::uuid,x),'active' from unnest($2::uuid[]) x",[actor,peers]);
 await corePg.query('insert into farm_friend_held_transcript_fixture.approved_target_pairs_v1 select $1,$2,x from unnest($3::uuid[]) x',[marker,actor,peers]);
 const coreOrigin='https://core-receipt-qa.vercel.app';
 await corePg.query('insert into farm_friend_held_transcript_fixture.leases values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[marker,coreOrigin,farmDeployment,coreDeployment,keyId,expiry,'https://farm-receipt-qa.vercel.app',farmSource,coreSource,[actor]]);
 await corePg.exec('set session authorization farm_v2_qa_core_witness');
 const {createRequire}=await import('node:module');const vm=await import('node:vm');
 const require=createRequire(import.meta.url),lib=createRequire(process.env.QA_ADAPTER_NODE_MODULES_ANCHOR);
 const ts=lib('typescript'); const {heldPublicKeyFingerprint}=await import(pathToFileURL(coreDir+'/src/features/farm/batchHeldTranscript.mjs').href);
 const code=ts.transpileModule(read(coreDir+'/src/features/farm/batchCandidateQaExactReleaseBegin.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.deepEqual(code.diagnostics,[]);
 const issuer={};vm.runInNewContext(code.outputText,{exports:issuer,Buffer,Response,URL,require:n=>n==='./batchHeldTranscript.mjs'?{heldPublicKeyFingerprint}:n==='zod'?lib(n):require(n)});
 const req=new Request(coreOrigin+'/api/replit/farm-v2/friends/fixed664-qa/release-proof-begin',{method:'POST',body:JSON.stringify({launchToken:'fvs1.'+'C'.repeat(43),targetId:target,operationId:left,targetOperationId:right,parentId:parent,requestId:id,kind:'ASSIST',dayStart:day})});
 const nativeScope=(await corePg.query('select farm_friend_held_transcript_fixture.witness_read_scope_v1($1,$2,$3) as out',[coreOrigin,coreDeployment,coreSource])).rows[0].out;
 const env={FARM_FRIEND_QA_RELEASE_PROOF_BEGIN:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'fixed664-qa',VERCEL_DEPLOYMENT_ID:coreDeployment,VERCEL_GIT_COMMIT_SHA:coreSource,FARM_FRIEND_QA_CORE_PRIVATE_KEY_B64:privateKey.export({format:'der',type:'pkcs8'}).toString('base64')};
 const actual=await issuer.issueExactQaReleaseBegin(req,nativeScope,{actorId:actor,appId:'qiankun-futian',expiresAt:new Date(expiry).toISOString()},env,(q,v)=>corePg.query(q,v));
 assert.equal(actual.status,200,'corrected native exact hosted issuer');const actualEnvelope=await actual.json();
 await corePg.exec('set session authorization farm_v2_friend_release_core_operator');
 const h=await witnessed(pair,actualEnvelope);assert.equal(h?.persisted,true);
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
 let attempts=0;const sources={verifyOperatorRuntime:async()=>true,audit:async()=>{},farm:pg,core:{query:async(q,args)=>{const real=await corePg.query(q,args);attempts++;if(attempts===1)throw Error("lost Core response");return real;}}};
 const recovery={operationId:left,caseId:"qa-release-delta",operator:"local-fixture",evidence:"real native Farm exact receipt"};
 await assert.rejects(recoverProductionFriendPair(recovery,sources),/lost Core response/);
 assert.deepEqual(await recoverProductionFriendPair(recovery,sources),{settled:true,outcome:"COMMITTED",receipt:result});
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const replay=await one("select farm_v2_friend_candidate_journal_v1.read_committed_child($1,$2,$3) out",[secret,target,day]);
 assert.equal(replay.coreSettled,true);assert.deepEqual(replay.receipt,result);
 assert.equal(await one(call,[...args,h.heldDigest,null]),null);
 await corePg.exec('set session authorization postgres');
 const settled=await corePg.query("select count(*)::int as n from public.farm_v2_paid_operations where state='SETTLED'");assert.equal(settled.rows[0].n,2);
 console.log('FRIEND_DUAL_NATIVE_HOSTED_ISSUER_ASSET_END_PASS');
} catch(error) {console.error(JSON.stringify({message:error.message,code:error.code,where:error.where,detail:error.detail}));process.exitCode=1;}
finally {await Promise.all([pg.close(),corePg.close()]);}