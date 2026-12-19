import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { createEmptyFarmWarehouse } from "../../artifacts/qiankun-farm/src/game/v2/warehouseRuntime";

async function main() {
  const port=Number(process.env.FRIEND_STAGE_LOCAL_PORT), root=process.env.FRIEND_STAGE_ROOT;
  assert.ok(process.env.FRIEND_STAGE_FIXTURE==="disposable-loopback"&&root&&port>1024&&port<65536);
  const connect=(database:string)=>new pg.Pool({host:"127.0.0.1",port,user:"postgres",database,ssl:false});
  const admin=connect("postgres"), game=connect("farm_v2_friend_one_click"), journal=connect("farm_v2_friend_batch_stage");
  const actor="00000000-0000-4000-8000-000000000001";
  const id=(i:number)=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
  const kind=process.env.FRIEND_STAGE_KIND??"ASSIST";
  assert.ok(kind==="BORROW"||kind==="ASSIST");
  const targetCount=kind==="BORROW"?50:30;
  const ids=Array.from({length:targetCount},(_,i)=>id(100+i));
  const token="fvs1."+randomBytes(32).toString("base64url"), secret=randomBytes(16).toString("hex");
  const active=new Map<string,{targetId:string;targetOperationId:string}>();
  let begin=0,end=0, rosterReads=0,targetReads=0, roll=false, fatallyLost=false;
  let signalFirst!:()=>void, releaseFirst!:()=>void;
  const firstHeld=new Promise<void>(r=>signalFirst=r);
  const firstRelease=new Promise<void>(r=>releaseFirst=r);
  const realNow=Date.now;
  const server=createServer(async(req,res)=>{
    const payload=JSON.parse((await Array.fromAsync(req)).map(x=>String(x)).join(""));
    const reply=(status:number,x:unknown)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(x));};
    if(req.headers["x-farm-v2-shared-secret"]!==secret||payload.launchToken!==token||"userId" in payload) {
      reply(403,{error:"INVALID"});return;
    }
    if(req.url==="/api/replit/farm-v2/identity"){reply(200,{userId:actor,appId:"qiankun-futian"});return;}
    if(req.url==="/api/replit/farm-v2/friends"){
      if(payload.targetId===undefined){rosterReads++;reply(200,{friends:ids.map(id=>({id}))});}
      else {targetReads++;reply(ids.includes(payload.targetId)?200:403,{allowed:ids.includes(payload.targetId),targetPaidCrystals:0});}
      return;
    }
    if(req.url==="/api/replit/farm-v2/friends/authorization"){
      if(payload.phase==="begin"&&ids.includes(payload.targetId)&&payload.kind===kind){
        begin++;active.set(payload.operationId,payload);
        if(begin===1){signalFirst();await firstRelease;}
        if(roll)Date.now=()=>realNow()+86400000;
        reply(200,{operationId:payload.operationId,targetOperationId:payload.targetOperationId,effectivePaidCrystals:0,targetPaidCrystals:0});return;
      }
      if(payload.phase==="end"&&active.get(payload.operationId)?.targetOperationId===payload.targetOperationId){
        end++;active.delete(payload.operationId);
        if(!fatallyLost){fatallyLost=true;reply(503,{error:"TEST_LOST_END_RESPONSE"});}
        else reply(200,{settled:true});
        return;
      }
    }
    reply(403,{error:"INVALID"});
  });
  let pools: {end():Promise<unknown>}[]=[];
  try {
    assert.deepEqual((await admin.query("select host(inet_server_addr()) host,current_database() db")).rows[0],{host:"127.0.0.1",db:"postgres"});
    await admin.query("CREATE DATABASE farm_v2_friend_one_click");
    await admin.query("CREATE DATABASE farm_v2_friend_batch_stage");
    assert.deepEqual((await game.query("select host(inet_server_addr()) host,current_database() db")).rows[0],{host:"127.0.0.1",db:"farm_v2_friend_one_click"});
    for(const f of ["0001_farm_v2_authority_reconciliation.sql","0002_farm_v2_game_baseline.sql"])
      await game.query(await readFile(root+"/lib/db/migrations/"+f,"utf8"));
    await journal.query("SET farm_v2.friend_batch_stage_install='isolated';"+await readFile(root+"/qa/farm-friend-batch-stage/journal.sql","utf8"));
    for(const uid of [actor,...ids]) await game.query(
      "INSERT INTO farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,first_farm_entered_at) VALUES ($1,'{}',$2,'{}','{}','{}',now()-interval '21 days')",
      [uid,createEmptyFarmWarehouse()]);
    const past=new Date(Date.now()-7200000);
    for(const uid of ids.slice(0,2)) await game.query(
      "INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) VALUES ($1,$3,'MATURE',true,20,$2,$2)",
      [uid,past,kind==="BORROW"?2:1]);
    await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
    const addr=server.address();assert.ok(addr&&typeof addr==="object");
    delete process.env.VERCEL_ENV;
    for(const key of ["FARM_V2_LOCAL_COINS_ENABLED","FARM_V2_FRIEND_SOCIAL_PROOF","FARM_V2_TALISMAN_ENABLED"])delete process.env[key];
    Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:`postgres://postgres@127.0.0.1:${port}/farm_v2_friend_one_click`,
      PLATFORM_BASE_URL:`http://127.0.0.1:${addr.port}`,FARM_V2_BRIDGE_SHARED_SECRET:secret,
      FARM_V2_ONE_CLICK_FRIEND_PROOF:"1",FARM_V2_FRIEND_BATCH_CHILD_STAGING:"1",
      FARM_V2_FRIEND_BATCH_CORE_STAGING:"1",FARM_V2_FRIEND_BATCH_STAGING_JOURNAL:"1"});
    const {runStagedFriendBatch}=await import("../../artifacts/api-server/src/lib/farm-v2-friend-batch-stage");
    const {pool}=await import("@workspace/db");
    const {farmAuthorityPool}=await import("../../artifacts/api-server/src/lib/farm-v2-authority");
    pools=[pool,farmAuthorityPool];
    const stage={
      async transaction<T>(fn:(q:(sql:string,args?:readonly unknown[])=>Promise<any>)=>Promise<T>){
        const c=await journal.connect();
        try{await c.query("BEGIN; SET LOCAL ROLE farm_friend_batch_stage_writer");const value=await fn((s,args=[])=>c.query(s,[...args]));await c.query("COMMIT");return value;}
        catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
      },
      async withBatchLock(key:string,run:()=>Promise<any>){
        const c=await journal.connect();
        try{const r=await c.query("select pg_try_advisory_lock(hashtextextended($1,0)) as held",[key]);
          return r.rows[0].held?await run():null;}
        finally{c.release(true);}
      },
    };
    const req={actorId:actor,launchToken:token,requestId:id(12),kind};
    const first=runStagedFriendBatch(req,stage);
    const held=setTimeout(releaseFirst,3500);
    try {
      await Promise.race([firstHeld,first.then(()=>{throw Error("Never reached held Core begin");})]);
      const competing=await runStagedFriendBatch(req,stage);
      assert.deepEqual(competing,{status:"pending",successful:0,skipped:0,pending:targetCount});
      assert.equal(begin,1);
    } finally { clearTimeout(held);releaseFirst(); }
    const result=await first;
    assert.deepEqual(result,{status:"complete",successful:2,skipped:targetCount-2,pending:0});
    assert.equal(begin,targetCount);assert.equal(end,targetCount);assert.equal(active.size,0);
    assert.equal(rosterReads,2);assert.equal(targetReads,targetCount);
    const counts=async()=> (await game.query(`select
      (select count(*) from farm_v2_mutation where user_id=$1 and transaction_state='COMPLETED') as receipts,
      (select count(*) from farm_v2_mutation where user_id=$1 and response->>'successful'='true') as applied,
      (select count(*) from farm_v2_land where version=1 and lifecycle=$3 and planted_quantity=$4) as changed,
      (select sum((warehouse_state->'crops'->>$5)::int) from farm_v2_player_state where user_id=ANY($2)) as crop`,
      [actor,kind==="BORROW"?[actor]:ids.slice(0,2),kind==="BORROW"?"MATURE":"EMPTY",kind==="BORROW"?14:0,kind==="BORROW"?"2":"1"])).rows[0];
    const initial=await counts();
    assert.equal(initial.receipts,String(targetCount));assert.equal(initial.applied,"2");assert.equal(initial.changed,"2"); assert.equal(initial.crop,kind==="BORROW"?"12":"40");
    assert.deepEqual(await runStagedFriendBatch(req,stage),result);
    assert.deepEqual(await counts(),initial);
    assert.equal(begin,targetCount);assert.equal(rosterReads,2);
    const attempts=await game.query("select count(*) as n from farm_v2_authorization_attempt where state='SETTLED'");
    assert.equal(attempts.rows[0].n,String(targetCount*2));
    roll=true;
    const expired=await runStagedFriendBatch({...req,requestId:id(13)},stage);
    Date.now=realNow;
    assert.deepEqual(expired,{status:"expired",successful:0,skipped:0,pending:targetCount});
    assert.equal(begin,targetCount+1);assert.equal(end,targetCount+1);assert.deepEqual(await counts(),initial);
    console.log("PASS native PG:",kind,"two actual writes,",targetCount,"paired authority checks, crash-after-commit receipt recovery, one roster, immutable replay and 05:00 refusal.");
  } finally {
    Date.now=realNow;
    server.close();
    for(const pool of [...pools,admin,game,journal])await pool.end();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
