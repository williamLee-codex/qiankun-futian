import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {recoverRegisteredNoBeginFriendPair} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const farm=new PGlite(),core=new PGlite();
const read=f=>readFileSync("docs/sql/candidates/"+f,"utf8");
const git=(rev,p)=>execFileSync("git",["show",rev+":"+p],{encoding:"utf8",maxBuffer:4e6});
const src=p=>git("HEAD",p);
const m=(source,pattern)=>{const part=source.match(pattern)?.[0];if(!part)throw Error("missing exact fixture source:"+pattern);return part;};
const one=async(db,q,p=[])=> (await db.query(q,p)).rows[0]?.out;
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actor=id(1),target=id(2),parent=id(3),day=Date.parse("2026-12-23T05:00:00+08:00");
const makePair=n=>({actorId:actor,targetId:target,parentId:parent,requestId:"farm-assist-all:"+day+":"+id(n+100),kind:"ASSIST",dayStart:day,operationId:id(n),targetOperationId:id(n+1)});
const K=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const params=p=>K.map(k=>p[k]);
const runtime="docs/sql/candidates/farm-friend-production-runtime.candidate.sql";
const assets="docs/sql/candidates/farm-friend-held-receipt-fence.candidate.sql";
const coreFixture=src("qa/farm-friend-isolated-neon/core-owner-bootstrap.sql");
const migrations="artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/";
try{
 for(const db of [farm,core])await db.exec("create role anon;create role authenticated;create role service_role;create role fixture_operator;create role fixture_player;set farm_v2.friend_no_begin_install='reviewed-candidate'");
 await core.exec("create schema auth;create table auth.users(id uuid primary key);");
 for(const table of ["farm_v2_paid_operations","farm_v2_friend_operations"])await core.exec(m(coreFixture,new RegExp("CREATE TABLE public\\."+table+"[\\s\\S]+?;")));
 await core.exec(m(src(migrations+"0127_farm_v2_paid_operation_authority.sql"),/CREATE OR REPLACE FUNCTION public\.farm_v2_end_paid_operation[\s\S]+?\$fn\$;/));
 await core.exec(m(src(migrations+"0131_farm_v2_friend_operation_barrier.sql"),/CREATE FUNCTION public\.farm_v2_end_friend_operation[\s\S]+?\$fn\$;/));
 const release=git("b13a352b","docs/sql/candidates/core-farm-friend-release-fence.candidate.sql");
 await core.exec("create schema farm_core_friend_fence_release;"+m(release,/CREATE TABLE farm_core_friend_fence_release\.claims[\s\S]+?;/)+m(release,/CREATE FUNCTION farm_core_friend_fence_release\.lock_if_free[\s\S]+?\$body\$;/));
 await core.query("insert into auth.users values($1),($2)",[actor,target]);
 await farm.exec("create schema farm_v2_friend_batch_release;create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text,settled_at timestamptz,core_settled_at timestamptz);create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb);");
 for(const table of ["plans","pairs","begin_recovery"])await farm.exec(m(src(runtime),new RegExp("CREATE TABLE farm_v2_friend_batch_release\\."+table+"[\\s\\S]+?;")));
 await farm.exec(m(src(assets),/CREATE TABLE farm_v2_friend_batch_release\.verified_holds[\s\S]+?;/));
 await farm.query("insert into farm_v2_friend_batch_release.plans(actor,parent,kind,plan) values($1,$2,'ASSIST','{}')",[actor,parent]);
 await core.exec(read("core-friend-registered-no-begin-closed.candidate.sql"));
 await farm.exec(read("farm-friend-registered-no-begin-closed.candidate.sql"));
 const ffn="farm_v2_friend_batch_release.fence_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid)";
 const rfn="farm_v2_friend_batch_release.record_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,jsonb)";
 const cfn="farm_core_friend_fence_release.tombstone_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,jsonb)";
 for(const [db,fn] of [[farm,ffn],[farm,rfn],[core,cfn]])assert.equal(await one(db,"select has_function_privilege('fixture_player',$1,'execute') out",[fn]),false);
 await farm.exec("grant usage on schema farm_v2_friend_batch_release to fixture_operator;grant execute on function "+ffn+","+rfn+" to fixture_operator");
 await core.exec("grant usage on schema farm_core_friend_fence_release to fixture_operator;grant execute on function "+cfn+" to fixture_operator");
 async function seed(p){
  await farm.exec("set session authorization postgres");
  await farm.query("insert into farm_v2_friend_batch_release.pairs(actor,target,parent,child_request,kind,day_start,operation,target_operation) values($1,$2,$3,$4,$5,$6,$7,$8)",params(p));
  await farm.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,'FRIEND:ASSIST','OPEN',null,null),($4,$5,$3,'FRIEND:ASSIST','OPEN',null,null)",[p.operationId,actor,p.requestId,p.targetOperationId,target]);
 }
 async function recover(p){
  await farm.exec("set session authorization fixture_operator");await core.exec("set session authorization fixture_operator");
  try{return await recoverRegisteredNoBeginFriendPair({pair:p,caseId:"fixture",operator:"fixture",evidence:"exact independently verified registered pair"},{verifyOperatorRuntime:async()=>true,audit:async()=>{},farm,core});}
  finally{await farm.exec("set session authorization postgres");await core.exec("set session authorization postgres");}
 }
 const p=makePair(10);await seed(p);
 assert.deepEqual(await recover(p),{settled:true,outcome:"NO_WRITE",receipt:null});
 assert.deepEqual(await recover(p),{settled:true,outcome:"NO_WRITE",receipt:null});
 assert.equal(await one(farm,"select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1 and state='FENCED' and core_settled_at is not null",[p.requestId]),2);
 assert.equal(await one(farm,"select count(*)::int out from public.farm_v2_mutation where request_id=$1",[p.requestId]),0);
 assert.equal(await one(core,"select count(*)::int out from public.farm_v2_paid_operations where id in($1,$2) and action='canceled' and qualification=0 and state='SETTLED'",[p.operationId,p.targetOperationId]),2);
 assert.equal(await one(core,"select count(*)::int out from farm_core_friend_fence_release.no_begin_dispositions"),1);
 await assert.rejects(core.exec("delete from farm_core_friend_fence_release.no_begin_dispositions"),/IMMUTABLE/);
 const already=makePair(50);await seed(already);
 await core.query("select public.farm_v2_end_friend_operation($1,$2,$3,$4)",[actor,target,already.operationId,already.targetOperationId]);
 assert.deepEqual(await recover(already),{settled:true,outcome:"NO_WRITE",receipt:null});
 assert.equal(await one(core,"select count(*)::int out from farm_core_friend_fence_release.no_begin_dispositions where operation=$1 and target_operation=$2",[already.operationId,already.targetOperationId]),1);
 // Reusing the same operation IDs with a different parent/child identity is
 // not an idempotent replay, even when both exact paid tombstones exist.
 const forged={...already,parentId:id(99),requestId:"farm-assist-all:"+day+":"+id(991)};
 const forgedFence={...forged,outcome:"FENCED_NO_WRITE_NO_HOLD"};
 assert.equal(await one(core,"select farm_core_friend_fence_release.tombstone_registered_no_begin($1,$2,$3,$4,$5,$6,$7,$8,$9) out",[...params(forged),JSON.stringify(forgedFence)]),null);
 const partial=makePair(20);await seed(partial);
 await core.query("select public.farm_v2_end_paid_operation($1,$2)",[actor,partial.operationId]);
 await assert.rejects(recover(partial),/AWAITING_BOTH_ENDS/);
 assert.equal(await one(core,"select count(*)::int out from public.farm_v2_paid_operations where id in($1,$2)",[partial.operationId,partial.targetOperationId]),1);
 assert.equal(await one(farm,"select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1 and core_settled_at is not null",[partial.requestId]),0);
 const began=makePair(30);await seed(began);
 await core.query("insert into public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) values($1,$2,$3,'ASSIST',0,'OPEN'),($4,$5,$3,'ASSIST',0,'OPEN')",[began.operationId,actor,began.requestId,began.targetOperationId,target]);
 await core.query("insert into public.farm_v2_friend_operations(id,target_operation_id,actor_id,target_id,request_id,kind,state) values($1,$2,$3,$4,$5,'ASSIST','OPEN')",[began.operationId,began.targetOperationId,actor,target,began.requestId]);
 await core.query("insert into farm_core_friend_fence_release.claims(operation_id,parent_id,day_start,member_threshold) values($1,$2,$3,30)",[began.operationId,parent,day]);
 await assert.rejects(recover(began),/AWAITING_BOTH_ENDS/);
 assert.equal(await one(core,"select count(*)::int out from public.farm_v2_paid_operations where id in($1,$2) and state='OPEN'",[began.operationId,began.targetOperationId]),2);
 const hold=makePair(40);await seed(hold);
 await farm.query("insert into farm_v2_friend_batch_release.verified_holds(actor,target,parent,child_request,kind,day_start,operation,target_operation,held_digest,verified_at_ms,expires_at_ms) values($1,$2,$3,$4,$5,$6,$7,$8,$9,1,2)",[...params(hold),"a".repeat(64)]);
 await assert.rejects(recover(hold),/EVIDENCE_REQUIRED/);
 assert.equal(await one(farm,"select count(*)::int out from public.farm_v2_authorization_attempt where request_id=$1 and state='OPEN'",[hold.requestId]),2);
 assert.equal(await one(core,"select count(*)::int out from public.farm_v2_paid_operations where id in($1,$2)",[hold.operationId,hold.targetOperationId]),0);
 console.log("EXACT_REGISTERED_NO_BEGIN_TOMBSTONE_PGLITE_PASS (two independent local DBs, exact existing End, replay, partial, signed claim/hold refusal, no mutation, ACL closed)");
}finally{await farm.close();await core.close();}
