import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { sql } from "drizzle-orm";
import { friendBatchChildId, makeBorrowAllPlan } from "../../artifacts/api-server/src/lib/farm-v2-borrow-all";

async function main() {
  const port=Number(process.env.ROSTER_NATIVE_TEST_PORT), root=process.env.FRIEND_STAGE_ROOT;
  const coreSource=process.env.CORE_FENCE_SOURCE;
  assert.ok(port>0&&port<=65535&&process.env.CORE_FENCE_FIXTURE==="disposable-loopback"&&root&&coreSource);
  const cfg={host:"127.0.0.1",port,user:"postgres",ssl:false,statement_timeout:8000};
  const admin=new pg.Pool({...cfg,database:"postgres"});
  const farm=new pg.Pool({...cfg,database:"farm_v2_friend_one_click"});
  const core=new pg.Pool({...cfg,database:"farm_core_friend_fence_stage"});
  const journal=new pg.Pool({...cfg,database:"farm_v2_friend_batch_stage"});
  const id=(i:number)=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
  const source=(n:string)=>require("node:fs").readFileSync(n.startsWith("0022")?process.env.CORE_BATCH_OVERLAY+"/0022-table-fixture.sql":coreSource+"/"+n,"utf8");
  const busy={code:"55P03",message:"FARM_BATCH_MEMBERSHIP_BUSY"};
  type Group={actor:string;members:string[];ids:string[];args:(string|number)[];request:string};
  let pools:{end():Promise<unknown>}[]=[];
  const close=async(p:Group)=>core.query("select public.farm_v2_end_friend_operation($1,$2,$3,$4)",p.args.slice(0,4));
  const witnessDrop=(p:Group)=>core.query("delete from public.platform_friendships where user_a_id=$1 and user_b_id=$2",[p.actor,p.members[1]]);
  const coreState=async(p:Group)=>(await core.query("select state from public.farm_v2_friend_operations where id=$1",[p.ids[0]])).rows[0]?.state;
  const farmState=async(p:Group)=>(await farm.query("select state,core_settled_at is not null as acknowledged from farm_v2_authorization_attempt where id=any($1::uuid[]) order by id",[p.ids])).rows;
  const receipt=async(p:Group)=>(await farm.query("select action,response,transaction_state from farm_v2_mutation where user_id=$1 and request_id=$2",[p.actor,p.request])).rows[0];
  const writes=async(p:Group)=>(await farm.query("select count(*)::int as n from public.stage_domain_writes where actor=$1",[p.actor])).rows[0].n;
  const start=async(p:Group)=>core.query("select public.farm_v2_begin_friend_batch_child_v1($1,$2,$3,$4,$5,$6,$7,$8)",p.args);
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
    await farm.query("insert into public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start) values($3,$4,$1,$2,$7,$5,$6,$8)",p.args);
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
    await core.query("SET farm_v2.friend_batch_owner_review='approved-isolated-install';"+
      await readFile(process.env.CORE_BATCH_OVERLAY+"/supabase/migrations/0134_farm_v2_friend_batch_child_v1.review.sql","utf8"));
    for(const file of ["0001_farm_v2_authority_reconciliation.sql","0002_farm_v2_game_baseline.sql"])
      await farm.query(await readFile(root+"/lib/db/migrations/"+file,"utf8"));
    await farm.query(await readFile(root+"/qa/farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql","utf8"));
    await farm.query("CREATE TABLE public.stage_domain_writes(actor text NOT NULL,request text NOT NULL,PRIMARY KEY(actor,request))");
    Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:`postgres://postgres@127.0.0.1:${port}/farm_v2_friend_one_click`});
    delete process.env.FARM_V2_LOCAL_COINS_ENABLED;
    const {runFarmV2IdempotentMutation}=await import("../../artifacts/api-server/src/lib/farm-v2-idempotency");
    const {farmAuthorityContext}=await import("../../artifacts/api-server/src/lib/farm-v2-authority-context");
    const {makeFarmFriendPairedRecovery}=await import("../../artifacts/api-server/src/lib/farm-v2-friend-paired-recovery");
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

    let current: Group, calls=0, dropAck=false;
    process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1="1";
    const recover=makeFarmFriendPairedRecovery({
      async authenticate(req){return req.headers.get("x-disposable-qaproof")==="synthetic"?
        {id:"native-named-operator",appId:"qiankun-futian",scope:"farm.friend.batch.recover"}:null;},
      async core(name,args){
        assert.equal(name,"farm_v2_end_paid_operation");
        const all=await farmState(current);
        assert.equal(all.length,2);
        assert.ok(all.every(x=>x.state==="FENCED"));
        assert.ok(current.ids.includes(args.p_operation_id as string));
        calls++;
        await core.query("select public.farm_v2_end_paid_operation($1,$2)",[args.p_user_id,args.p_operation_id]);
        if(dropAck){dropAck=false;throw Error("NATIVE_END_ACK_LOST");}
      }
    });
    const request=new Request("https://example.com",{method:"POST",headers:{"x-disposable-qaproof":"synthetic"}});
    const execute=(p:Group)=>{current=p;return recover(request,{operationId:p.ids[0],evidence:"isolated native ambiguity proof"});};
    const absent=await seed(1,false);
    await assert.rejects(recover(new Request("https://example.com",{method:"POST"}),{operationId:absent.ids[0],evidence:"synthetic"}),/EVIDENCE_REQUIRED/);
    assert.equal(calls,0);
    assert.equal((await execute(absent)).outcome,"no-write");
    await assert.rejects(start(absent),/AUTHORIZATION_CONFLICT/);
    assert.equal(await writes(absent),0);

    const committed=await seed(2);
    await run(committed); // Actual domain commit whose caller result is discarded.
    assert.equal((await receipt(committed)).transaction_state,"COMPLETED");
    assert.equal(await coreState(committed),"OPEN");
    await assert.rejects(witnessDrop(committed),busy);
    dropAck=true;
    await assert.rejects(execute(committed),/NATIVE_END_ACK_LOST/);
    assert.equal(await coreState(committed),"OPEN");
    await assert.rejects(witnessDrop(committed),busy);
    assert.equal((await execute(committed)).outcome,"replay");
    assert.equal(await coreState(committed),"SETTLED");
    assert.equal((await witnessDrop(committed)).rowCount,1);
    assert.equal(await writes(committed),1);

    const heldNoLocalWrite=await seed(3);
    const savedConnect=farmAuthorityPool.connect.bind(farmAuthorityPool);
    let injected=false;
    (farmAuthorityPool as any).connect=async()=>{
      const leased=await savedConnect(), q=leased.query.bind(leased);
      (leased as any).query=async(sql:string,...params:unknown[])=>{
        const result=await (q as any)(sql,...params);
        if(sql==="COMMIT"&&!injected){injected=true;throw Error("NATIVE_FARM_ACK_LOST");}
        return result;
      };
      return leased;
    };
    const before=calls;
    try{await assert.rejects(execute(heldNoLocalWrite),/NATIVE_FARM_ACK_LOST/);}
    finally{(farmAuthorityPool as any).connect=savedConnect;}
    assert.equal(calls,before);
    assert.equal(await coreState(heldNoLocalWrite),"OPEN");
    assert.ok((await farmState(heldNoLocalWrite)).every(x=>x.state==="FENCED"&&!x.acknowledged));
    assert.equal((await execute(heldNoLocalWrite)).outcome,"no-write");
    assert.equal(await coreState(heldNoLocalWrite),"SETTLED");
    assert.equal(await writes(heldNoLocalWrite),0);
    assert.equal(calls,7);
    console.log("NATIVE_FARM_CORE_PAIRED_RECOVERY_PG16_PASS");
  }finally{
    await Promise.allSettled([...pools,admin,farm,core,journal].map(p=>p.end()));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});