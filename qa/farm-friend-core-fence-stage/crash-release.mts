import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { sql } from "drizzle-orm";
import { friendBatchChildId, makeBorrowAllPlan } from "../../artifacts/api-server/src/lib/farm-v2-borrow-all";

async function main() {
  const port=Number(process.env.CORE_FENCE_STAGE_PORT), root=process.env.FRIEND_STAGE_ROOT;
  const coreSource=process.env.CORE_FENCE_SOURCE;
  assert.ok(port>=56000&&port<=56999&&process.env.CORE_FENCE_FIXTURE==="disposable-loopback"&&root&&coreSource);
  const cfg={host:"127.0.0.1",port,user:"postgres",ssl:false,statement_timeout:8000};
  const admin=new pg.Pool({...cfg,database:"postgres"});
  const farm=new pg.Pool({...cfg,database:"farm_v2_friend_one_click"});
  const core=new pg.Pool({...cfg,database:"farm_core_friend_fence_stage"});
  const journal=new pg.Pool({...cfg,database:"farm_v2_friend_batch_stage"});
  const id=(i:number)=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
  const source=(n:string)=>execFileSync("git",["-C",coreSource,"show","0b617d2e:supabase/migrations/"+n],{encoding:"utf8"});
  const busy={code:"55P03",message:"FARM_BATCH_MEMBERSHIP_BUSY"};
  type Group={actor:string;members:string[];ids:string[];args:(string|number)[];request:string};
  let pools:{end():Promise<unknown>}[]=[];
  const close=async(p:Group)=>core.query("select public.farm_v2_end_friend_operation($1,$2,$3,$4)",p.args.slice(0,4));
  const witnessDrop=(p:Group)=>core.query("delete from public.platform_friendships where user_a_id=$1 and user_b_id=$2",[p.actor,p.members[1]]);
  const coreState=async(p:Group)=>(await core.query("select state from public.farm_v2_friend_operations where id=$1",[p.ids[0]])).rows[0]?.state;
  const farmState=async(p:Group)=>(await farm.query("select state,core_settled_at is not null as acknowledged from farm_v2_authorization_attempt where id=any($1::uuid[]) order by id",[p.ids])).rows;
  const receipt=async(p:Group)=>(await farm.query("select action,response,transaction_state from farm_v2_mutation where user_id=$1 and request_id=$2",[p.actor,p.request])).rows[0];
  const writes=async(p:Group)=>(await farm.query("select count(*)::int as n from public.stage_domain_writes where actor=$1",[p.actor])).rows[0].n;
  const start=async(p:Group)=>core.query("select farm_core_friend_fence_stage.begin_child($1,$2,$3,$4,$5,$6,$7,$8)",p.args);
  async function seed(slot:number, useBegin=true):Promise<Group> {
    const actor=id(slot), ids=[id(slot*1000),id(slot*1000+1)];
    const members=Array.from({length:30},(_,i)=>id(slot*100+i+10));
    const day=Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
    const parent=id(slot*1000+3);
    const request="farm-assist-all:"+day+":"+friendBatchChildId(actor,parent,members[0],"ASSIST");
    const p={actor,members,ids,request,args:[actor,members[0],...ids,request,"ASSIST",parent,day]};
    await core.query("insert into auth.users(id) select unnest($1::uuid[])",[[actor,...members]]);
    await core.query("insert into core.users(id,auth_user_id,status) select u,u,'active' from unnest($1::uuid[]) u",[[actor,...members]]);
    await core.query("insert into public.platform_friendships(user_a_id,user_b_id) select $1,u from unnest($2::uuid[]) u",[actor,members]);
    // Same order as Farm's withFarmFriendAuthority: durable attempt pair before Core Begin.
    await farm.query("insert into farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,$5,'FRIEND:ASSIST','OPEN'),($3,$4,$5,'FRIEND:ASSIST','OPEN')",
      [ids[0],actor,ids[1],members[0],request]);
    if(useBegin)await start(p);
    return p;
  }
  try{
    assert.deepEqual((await admin.query("select host(inet_server_addr()) host,current_database() db")).rows[0],{host:"127.0.0.1",db:"postgres"});
    await admin.query("CREATE DATABASE farm_core_friend_fence_stage");
    await admin.query("CREATE DATABASE farm_v2_friend_one_click");
    await admin.query("CREATE DATABASE farm_v2_friend_batch_stage");
    await journal.query("SET farm_v2.friend_batch_stage_install='isolated';"+
      await readFile(root+"/qa/farm-friend-batch-stage/journal.sql","utf8"));
    await core.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE SCHEMA auth; CREATE SCHEMA core;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,banned_until timestamptz,deleted_at timestamptz);
      CREATE TABLE core.users(id uuid PRIMARY KEY,auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),status text NOT NULL,deleted_at timestamptz);
      CREATE TABLE core.wallets(id uuid PRIMARY KEY,user_id uuid REFERENCES core.users(id));
      CREATE TABLE core.wallet_ledgers(id uuid PRIMARY KEY,wallet_id uuid,entry_type text,currency_type text,amount int);
      CREATE TABLE public.launch_tokens(user_id uuid,app_id text,revoked_at timestamptz);
      CREATE TABLE public.farm_v2_sessions(user_id uuid,revoked_at timestamptz);`);
    const relation=source("0022_create_platform_friends_and_farm_assists.sql").match(/CREATE TABLE IF NOT EXISTS public\.platform_friendships \([\s\S]+?\n\);/)?.[0];
    assert.ok(relation); await core.query(relation);
    for(const file of ["0125_farm_v2_paid_auth_identity.sql","0126_farm_v2_account_revocation.sql",
      "0127_farm_v2_paid_operation_authority.sql","0131_farm_v2_friend_operation_barrier.sql"])await core.query(source(file));
    await core.query("SET farm_v2.friend_core_fence_stage_install='isolated';"+
      await readFile(root+"/qa/farm-friend-core-fence-stage/fence.sql","utf8"));
    for(const file of ["0001_farm_v2_authority_reconciliation.sql","0002_farm_v2_game_baseline.sql"])
      await farm.query(await readFile(root+"/lib/db/migrations/"+file,"utf8"));
    await farm.query("CREATE TABLE public.stage_domain_writes(actor text NOT NULL,request text NOT NULL,PRIMARY KEY(actor,request))");
    Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:`postgres://postgres@127.0.0.1:${port}/farm_v2_friend_one_click`});
    delete process.env.FARM_V2_LOCAL_COINS_ENABLED;
    const {runFarmV2IdempotentMutation}=await import("../../artifacts/api-server/src/lib/farm-v2-idempotency");
    const {farmAuthorityContext}=await import("../../artifacts/api-server/src/lib/farm-v2-authority-context");
    const {recoverStagedFriendPair}=await import("./recover-staged-pair");
    process.env.FARM_V2_FRIEND_BATCH_RECOVERY_PROOF="1";
    const {fenceFarmAuthorization}=await import("../../artifacts/api-server/src/lib/farm-v2-reconciliation");
    const {farmAuthorityPool}=await import("../../artifacts/api-server/src/lib/farm-v2-authority");
    const {pool}=await import("@workspace/db");
    pools=[farmAuthorityPool,pool];
    const run=(p:Group,pause:()=>Promise<void>=async()=>{}) => farmAuthorityContext.run({
      operationId:p.ids[0],userId:p.actor,qualification:0,targetQualification:0,
      participants:[{operationId:p.ids[0],userId:p.actor},{operationId:p.ids[1],userId:p.members[0]}],
    },()=>runFarmV2IdempotentMutation({userId:p.actor,requestId:p.request,
      action:`FRIEND:ASSIST:${p.members[0]}:AUTO`,participantUserIds:[p.members[0]],
      async execute(tx){await pause();await tx.execute(sql`insert into public.stage_domain_writes values(${p.actor},${p.request})`);
        return {successful:true,oneClick:true,landIds:[1]};}}));
    const reconcile=async(p:Group,half:number, opt:{lost?:boolean; beforeCore?:()=>Promise<void>}={}) => {
      const userId=half===0?p.actor:p.members[0], operationId=p.ids[half];
      return fenceFarmAuthorization({userId,operationId,requestId:p.request,caseId:"qa:"+operationId,
        actor:"isolated-operator",evidence:"native Core and Farm fixture",apply:true},async (name,args)=>{
        assert.equal(name,"farm_v2_end_paid_operation");
        assert.deepEqual(args,{p_user_id:userId,p_operation_id:operationId});
        const all=await farmState(p);
        assert.equal(all[half].state,"FENCED");
        if(opt.beforeCore)await opt.beforeCore();
        await core.query("select public.farm_v2_end_paid_operation($1,$2)",[userId,operationId]);
        if(opt.lost)throw Error("QA_END_ACK_LOST");
      });
    };

    // Committed receipt wins if the domain transaction already holds FOR SHARE.
    const committed=await seed(1);
    let entered!:()=>void, release!:()=>void;
    const started=new Promise<void>(r=>entered=r), held=new Promise<void>(r=>release=r);
    const inFlight=run(committed,async()=>{entered();await held;});
    await Promise.race([started,inFlight.then(()=>{throw Error("QA_NO_DOMAIN_LOCK");})]);
    let firstFenceReachedCore=false;
    const firstFence=reconcile(committed,0,{lost:true,beforeCore:async()=>{
      firstFenceReachedCore=true;
      assert.equal((await receipt(committed)).transaction_state,"COMPLETED");
      assert.equal(await writes(committed),1);
    }});
    try{
      for(let i=0;i<20;i++){
        const q=await farm.query("select exists(select from pg_stat_activity where wait_event_type='Lock' and query like 'update farm_v2_authorization_attempt set state=''FENCED''%') blocked");
        if(q.rows[0].blocked)break;
        if(i===19)throw Error("QA_EXPECTED_SHARED_FENCE_BLOCK");
        await new Promise(r=>setTimeout(r,25));
      }
      assert.equal(firstFenceReachedCore,false);
      await assert.rejects(witnessDrop(committed),busy);
    }finally{release();}
    assert.equal((await inFlight).successful,true);
    await assert.rejects(firstFence,{message:"QA_END_ACK_LOST"});
    assert.equal(await coreState(committed),"OPEN");
    await assert.rejects(witnessDrop(committed),busy);
    assert.deepEqual((await farmState(committed))[0],{state:"FENCED",acknowledged:false});
    assert.equal((await reconcile(committed,0)).status,"CLOSED"); // repeat same operator case
    assert.equal((await reconcile(committed,1)).status,"CLOSED");
    assert.equal(await coreState(committed),"SETTLED");
    assert.equal((await witnessDrop(committed)).rowCount,1);
    assert.equal((await receipt(committed)).response.successful,true);
    assert.equal(await writes(committed),1);
    await assert.rejects(run(committed),{message:"FARM_AUTHORIZATION_FENCED"});

    // No durable receipt is not evidence of no late write. Local fences come first.
    const uncertain=await seed(2);
    await core.query("update public.farm_v2_friend_operations set created_at=now()-interval '3 days' where id=$1",[uncertain.ids[0]]);
    assert.equal(await receipt(uncertain),undefined);
    await assert.rejects(witnessDrop(uncertain),busy);
    await reconcile(uncertain,0);
    await assert.rejects(run(uncertain),{message:"FARM_AUTHORIZATION_FENCED"});
    assert.equal(await coreState(uncertain),"OPEN");
    await reconcile(uncertain,1);
    assert.equal(await coreState(uncertain),"SETTLED");
    assert.equal((await witnessDrop(uncertain)).rowCount,1);
    assert.equal(await writes(uncertain),0);
    assert.equal(await receipt(uncertain),undefined);

    // Partial registration / delayed Begin: tombstones must defeat late Core grant.
    const delayed=await seed(3,false);
    await reconcile(delayed,0); await reconcile(delayed,1);
    await assert.rejects(start(delayed),/FARM_AUTHORIZATION_CONFLICT/);
    await assert.rejects(run(delayed),{message:"FARM_AUTHORIZATION_FENCED"});
    assert.equal(await writes(delayed),0);

    // Negative control in this disposable instance only: direct Core End
    // without local Farm fencing releases witness but does not prevent late write.
    const unsafe=await seed(4);
    await close(unsafe);
    assert.equal((await witnessDrop(unsafe)).rowCount,1);
    assert.equal((await run(unsafe)).successful,true);
    assert.equal(await writes(unsafe),1);
    // Verify the new private orchestration using an authenticated staging-writer
    // plan, persisted Core claim, actual Farm receipts and native Core grants.
    async function persist(p:Group) {
      const parent=String(p.args[6]);
      const plan=makeBorrowAllPlan({actorId:p.actor,requestId:parent,kind:"ASSIST",now:Date.now(),
        verifiedRoster:{allowed:true,ownerId:p.actor,friends:p.members.map(id=>({id,farmerEligible:false}))}});
      const c=await journal.connect();
      try {
        await c.query("BEGIN; SET LOCAL ROLE farm_friend_batch_stage_writer");
        await c.query("select set_config('farm_v2.friend_batch_actor',$1,true)",[p.actor]);
        await c.query("select farm_friend_batch_stage.apply('put',$1::uuid,$2::uuid,$3::jsonb)",[p.actor,parent,JSON.stringify(plan)]);
        await c.query("COMMIT");
      } catch(e){await c.query("ROLLBACK");throw e;} finally{c.release();}
    }
    const saved=await seed(5);
    const recovery={operationId:saved.ids[0],operator:"isolated-pair-operator",evidence:"verified staged saved pair"};
    await assert.rejects(recoverStagedFriendPair(recovery,{core,journal}),{message:"FARM_FRIEND_RECOVERY_EVIDENCE_REQUIRED"});
    assert.deepEqual((await farmState(saved)).map(x=>x.state),["OPEN","OPEN"]);
    await persist(saved);
    await run(saved);
    const steps:string[]=[];
    await assert.rejects(recoverStagedFriendPair(recovery,{core,journal,afterEnd:async half=>{
      steps.push(half.permit);
      assert.deepEqual((await farmState(saved)).map(x=>x.state),["FENCED","FENCED"]);
      throw Error("QA_RECOVERY_ACK_LOST");
    }}),{message:"QA_RECOVERY_ACK_LOST"});
    assert.equal(await coreState(saved),"OPEN");
    await assert.rejects(witnessDrop(saved),busy);
    assert.deepEqual(await recoverStagedFriendPair(recovery,{core,journal,afterEnd:async half=>{steps.push(half.permit);}}),
      {state:"settled",outcome:"replay"});
    assert.deepEqual(steps,[saved.ids[0],saved.ids[0],saved.ids[1]]);
    assert.deepEqual(await recoverStagedFriendPair(recovery,{core,journal,afterEnd:async()=>{throw Error("NO_REPEAT_END");}}),
      {state:"settled",outcome:"replay"});
    assert.equal(await writes(saved),1);
    assert.equal((await witnessDrop(saved)).rowCount,1);

    const stopped=await seed(6);
    await persist(stopped);
    // Uncertain/wrong durable receipt must block both End calls, without changing any local attempt.
    await farm.query("insert into farm_v2_mutation(request_id,user_id,action) values($1,$2,'QA:UNCONFIRMED')",[stopped.request,stopped.actor]);
    await assert.rejects(recoverStagedFriendPair({...recovery,operationId:stopped.ids[0]},{core,journal}),
      {message:"FARM_FRIEND_RECOVERY_EVIDENCE_REQUIRED"});
    assert.deepEqual((await farmState(stopped)).map(x=>x.state),["OPEN","OPEN"]);
    await assert.rejects(witnessDrop(stopped),busy);
    await farm.query("delete from farm_v2_mutation where request_id=$1 and user_id=$2",[stopped.request,stopped.actor]);
    assert.deepEqual(await recoverStagedFriendPair({...recovery,operationId:stopped.ids[0]},{core,journal}),
      {state:"settled",outcome:"no-write"});
    assert.equal((await witnessDrop(stopped)).rowCount,1);
    await assert.rejects(run(stopped),{message:"FARM_AUTHORIZATION_FENCED"});
    assert.equal(await writes(stopped),0);
    console.log("PASS private saved pair: read exact persisted claims+plan, atomic two-row Farm fence prior to End, audit retry, replay vs no-write and uncertain receipt refused.");
    console.log("PASS crash release: commit wins under share lock; no-write fenced before witness release; partial Begin canceled; lost End retried; Core-only End demonstrated unsafe.");
  }finally{
    for(const p of [...pools,admin,farm,core,journal])await p.end();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
