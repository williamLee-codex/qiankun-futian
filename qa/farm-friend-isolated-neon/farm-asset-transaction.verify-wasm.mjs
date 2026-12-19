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
 const marker="55777777-aaaa-4aaa-8777-222222222222", actor="55111111-aaaa-4aaa-8111-111111111111",
 parent="55444444-aaaa-4aaa-8444-222222222222", target="55222222-aaaa-4aaa-8222-111111111111", other="55333333-aaaa-4aaa-8333-111111111111";
 const left="55777777-aaaa-4aaa-8777-111111111111", right="55888888-aaaa-4aaa-8888-111111111111";
 const now=Date.now(), expiry=now+90_000, secret="A".repeat(43);
 const day=Number((await pg.query("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) as d")).rows[0].d);
 const hex=sha(JSON.stringify(["farm.v2.assist.all.v1",actor,parent,target]));
 const child=hex.slice(0,8)+"-"+hex.slice(8,12)+"-4"+hex.slice(13,16)+"-8"+hex.slice(17,20)+"-"+hex.slice(20,32);
 const id="farm-assist-all:"+day+":"+child;
 await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
 marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",
 "farm-receipt-qa.vercel.app","core-receipt-qa.vercel.app","dpl_0123456789abcdefghijklmnopq","dpl_abcdefghijklmnopqrstuvwxyzZ","a".repeat(40),"b".repeat(40),expiry]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values ($1,$2,$3,true)",[marker,actor,target]);

 await pg.exec(await source("./farm-register-child.review.sql"));
 await pg.exec(await source("./farm-asset-transaction.review.sql"));
 const sql="select farm_v2_friend_candidate_journal_v1.register_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) as out";
 const one=async(q,a=[])=>(await pg.query(q,a)).rows[0].out;
 const args=[secret,target,day,left,right];
 const count=()=>one("select count(*)::int as out from public.farm_v2_authorization_attempt where request_id=$1",[id]);
 await pg.exec("alter role farm_v2_qa_friend_runtime login; alter role farm_v2_qa_friend_verifier login; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) as out",[sha(secret),marker,actor,parent,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const call="select farm_v2_friend_candidate_journal_v1.asset_tx($1,$2,$3,$4,$5,$6::jsonb) as out";
 await pg.exec("set session authorization postgres");
 await pg.query("insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) select x, now()-interval '100 days','{}','{\"crops\":{},\"seeds\":{}}','{}','{}','{}' from unnest($1::text[]) as t(x)",[[actor,target,other]]);
 await pg.query("insert into public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) values($1,1,'MATURE',true,10,now()-interval '5 hours',now()-interval '1 hour'),($2,1,'MATURE',true,99,now()-interval '5 hours',now()-interval '1 hour')",[target,other]);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await one(sql,args),true);
 await pg.exec("set session authorization postgres");
 await pg.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values($1,$2)",[marker,"a".repeat(64)]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_hold_v1(operation_id,target_operation_id,marker,actor_id,target_id,parent_id,child_key,kind,day_start,farm_deployment,core_deployment,farm_source,core_source,required_members,signed_grant_digest,valid_until_ms,held,signing_key_id,signed_issued_at_ms) select $1,$2,marker,$3,$4,$5,$6,'ASSIST',$7,farm_deployment,core_deployment,farm_source,core_source,30,repeat('f',64),valid_until_ms,true,repeat('a',64),floor(extract(epoch FROM clock_timestamp())*1000)::bigint from public.farm_v2_friend_batch_candidate_scope_v1 where marker=$8",[left,right,actor,target,parent,id,day,marker]);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const prepare=()=>one(call,[...args,null]);
 function assemble(snapshot,kind){
   const current=Date.now(), rows=snapshot.lands.map(g=>({
     userId:g.user_id,landId:g.land_id,lifecycle:g.lifecycle,accessActive:g.access_active,
     plantedQuantity:g.planted_quantity,plantedAt:g.planted_at?new Date(g.planted_at):null,
     maturesAt:g.matures_at?new Date(g.matures_at):null,version:g.version,
   }));
   const input={kind,rows,oneClick:true,landId:0,targetId:target,now:current,
     actorQualification:0,targetQualification:0,dailyLimit:kind==="ASSIST"?30:50,targetFarmerActive:false,
     actorPetState:snapshot.actor.pets,targetPetState:snapshot.target.pets,actorWarehouse:snapshot.actor.warehouse,
     ownerWarehouse:snapshot.target.warehouse,ownerFirstFarmEnteredAt:new Date(snapshot.target.entered),
     interactionState:snapshot.actor.warehouse.workshop?.friendInteractions??createFriendInteractionState(current),
     revisedSpiritRules:false, random:()=>0.99};
   return createFriendAssetPatch(calculateFriendAssets(input),input);
 }
 let plan;
 const persist=(value=plan)=>one(call,[...args,JSON.stringify(value)]);
 const snapshot=async()=>one("select jsonb_build_object('actor',(select warehouse_state->'crops' from public.farm_v2_player_state where user_id=$1),'owner',(select warehouse_state->'crops' from public.farm_v2_player_state where user_id=$2),'land',(select planted_quantity from public.farm_v2_land where user_id=$2 and land_id=1),'other',(select planted_quantity from public.farm_v2_land where user_id=$3 and land_id=1),'receipts',(select count(*) from public.farm_v2_mutation where request_id=$4)) as out",[actor,target,other,id]);
 assert.equal(await persist({lands:[],interaction:{}}),null,"save must use the same transaction as prepare");
 await pg.exec("begin");
 assert.equal((await prepare()).lands.length,1);
 await assert.rejects(pg.exec("commit"),/FARM_FRIEND_CANDIDATE_COMMIT_FENCED/);
 await pg.exec("begin");
 const prepared=await prepare(); assert.equal(prepared.lands.length,1);
 plan=assemble(prepared,"ASSIST");
 assert.deepEqual(await persist(),{oneClick:true,successful:true,landIds:[1]});
 await pg.exec("rollback; set session authorization postgres");
 assert.deepEqual(await snapshot(),{actor:{},owner:{},land:10,other:99,receipts:0});
 await pg.exec("set session authorization farm_v2_qa_friend_runtime; begin");
 assert.equal((await prepare()).lands.length,1);
 await assert.rejects(persist({...plan,lands:[{...plan.lands[0],version:1}]}), /FARM_FRIEND_QA_ASSET_PLAN_INVALID/);
 await pg.exec("rollback; set session authorization postgres");
 assert.deepEqual(await snapshot(),{actor:{},owner:{},land:10,other:99,receipts:0});
 await pg.exec("set session authorization farm_v2_qa_friend_runtime; begin");
 assert.equal((await prepare()).lands.length,1);
 assert.deepEqual(await persist(),{oneClick:true,successful:true,landIds:[1]});
 await pg.exec("commit");
 assert.equal(await prepare(),null);
 await pg.exec("set session authorization postgres");
 assert.deepEqual(await snapshot(),{actor:{"1":1},owner:{"1":10},land:0,other:99,receipts:1});
 const bParent="55444444-aaaa-4aaa-8444-333333333333", bSecret="B".repeat(43);
 const bLeft="55777777-aaaa-4aaa-8777-333333333333",bRight="55888888-aaaa-4aaa-8888-333333333333";
 const hh=sha(JSON.stringify(["farm.v2.borrow.all.v1",actor,bParent,target]));
 const bKey="farm-borrow-all:"+day+":"+hh.slice(0,8)+"-"+hh.slice(8,12)+"-4"+hh.slice(13,16)+"-8"+hh.slice(17,20)+"-"+hh.slice(20,32);
 await pg.query("insert into public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) values($1,2,'MATURE',true,10,now()-interval '8 hours',now()-interval '2 hours')",[target]);
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'BORROW',$5) as out",[sha(bSecret),marker,actor,bParent,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const bArgs=[bSecret,target,day,bLeft,bRight];
 assert.equal(await one(sql,bArgs),true);
 await pg.exec("set session authorization postgres");
 await pg.query("insert into public.farm_v2_friend_batch_candidate_hold_v1(operation_id,target_operation_id,marker,actor_id,target_id,parent_id,child_key,kind,day_start,farm_deployment,core_deployment,farm_source,core_source,required_members,signed_grant_digest,valid_until_ms,held,signing_key_id,signed_issued_at_ms) select $1,$2,marker,$3,$4,$5,$6,'BORROW',$7,farm_deployment,core_deployment,farm_source,core_source,50,repeat('c',64),valid_until_ms,true,repeat('a',64),floor(extract(epoch FROM clock_timestamp())*1000)::bigint from public.farm_v2_friend_batch_candidate_scope_v1 where marker=$8",[bLeft,bRight,actor,target,bParent,bKey,day,marker]);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime; begin");
 const bSnapshot=await one(call,[...bArgs,null]);
 // Preserve the already posted assist count and cooldown when borrowing.
 const bPatch=assemble(bSnapshot,"BORROW");
 assert.deepEqual(await one(call,[...bArgs,JSON.stringify(bPatch)]),{oneClick:true,successful:true,landIds:[2]});
 await pg.exec("commit; set session authorization postgres");
 const bState=await one("select jsonb_build_object('borrowed',(select warehouse_state->'crops'->'2' from public.farm_v2_player_state where user_id=$1),'target2',(select planted_quantity from public.farm_v2_land where user_id=$2 and land_id=2),'targetWarehouse',(select warehouse_state->'crops' from public.farm_v2_player_state where user_id=$2)) as out",[actor,target]);
 assert.deepEqual(bState,{borrowed:3,target2:7,targetWarehouse:{"1":10}});
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const receiptSql="select farm_v2_friend_candidate_journal_v1.read_committed_child($1,$2,$3) as out";
 for(const [cap,op,peerOp,land] of [[secret,left,right,1],[bSecret,bLeft,bRight,2]]){
   const r=[cap,target,day], expected={operationId:op,targetOperationId:peerOp,coreSettled:false,
    receipt:{oneClick:true,successful:true,landIds:[land]}};
   assert.deepEqual(await one(receiptSql,r),expected);
   assert.deepEqual(await one(receiptSql,r),expected,"retry returns the same committed child");
   assert.equal(await one(receiptSql,[cap,other,day]),null,"other players are not addressable");
 }
 assert.equal(await one(call,[...bArgs,null]),null,"a committed borrow cannot prepare a second write");
 assert.equal(await one(call,[...bArgs,JSON.stringify(bPatch)]),null,"a committed borrow cannot apply a second write");
 await pg.exec("set session authorization postgres");
 assert.deepEqual(await snapshot(),{actor:{"1":1,"2":3},owner:{"1":10},land:0,other:99,receipts:1});
 assert.equal(await one("select count(*)::integer as out from public.farm_v2_mutation where user_id=$1 and request_id=$2",[actor,bKey]),1);
 assert.equal(await one("select planted_quantity as out from public.farm_v2_land where user_id=$1 and land_id=2",[target]),7);
 console.log("FARM_RESTRICTED_ASSET_ATOMIC_AND_RECEIPT_REPLAY_PASS");
}finally{await pg.close()}
