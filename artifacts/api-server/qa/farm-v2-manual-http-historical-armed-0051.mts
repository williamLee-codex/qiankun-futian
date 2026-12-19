import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import express from "express";
import pg from "pg";
import {PgDialect} from "drizzle-orm/pg-core";
import {requireFarmV2LaunchIdentity} from "../src/middlewares/farm-v2-launch-auth";
import {manualHarvest0051Inputs} from "../src/lib/farm-v2-harvest-input-0051";
import {finalizeFarmV2ManualHarvest0051} from "../src/lib/farm-v2-manual-finalize-0051";
import {attachRankEarnings,settledHarvestRank,readPublicFarmReceipt,writeFarmReceipt} from "../src/lib/farm-v2-rank-receipt";
import {executeOwnerHarvest0051} from "../../qiankun-farm/src/game/v2/ownerHarvest0051";
import {createEmptyFarmWarehouse} from "../../qiankun-farm/src/game/v2/warehouseRuntime";
import {createMissionState} from "../../qiankun-farm/src/game/v2/missionRuntime";
import {stampFarmHarvestBatch} from "../../qiankun-farm/src/game/v2/farmHarvestCarry";

async function main(){
const port=Number(process.env.EARNINGS_PORT), password=process.env.EARNINGS_PW;
assert(process.env.HISTORIC_ARMED_FIXTURE==="disposable-loopback"&&Number.isInteger(port)&&port>1023&&port<65536);
const pool=new pg.Pool({host:"127.0.0.1",port,password,user:"postgres",database:"farm_v2_neon_fixture"});
const original=globalThis.fetch;
const app=express(), server=createServer(app);
const u="00000000-0000-4000-8000-000000000001", other="00000000-0000-4000-8000-000000000002";
const tokens=new Map([u,other].map(x=>[x,"fvs1."+randomBytes(32).toString("base64url")]));
const origin="https://envelope-manual.local.invalid";
process.env.PLATFORM_BASE_URL=origin;
process.env.VERCEL_ENV="preview";
const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const oidc=enc({alg:"HS256"})+"."+enc({iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600})+".c3ludGhldGlj";
process.env.VERCEL_OIDC_TOKEN=oidc;
process.env.FARM_V2_BRIDGE_SHARED_SECRET=randomBytes(16).toString("hex");
process.env.REPLIT_APP_SHARED_SECRET=process.env.FARM_V2_BRIDGE_SHARED_SECRET;
delete process.env.FARM_V2_PLATFORM_AUTOMATION_SECRET;
process.env.FARM_V2_RANK_EARNINGS_CAPTURE="1";
delete process.env.FARM_V2_FARMER_SPIRIT_HISTORY;
try{
const q=(s,params=[])=>pool.query(s,params);
assert.deepEqual((await q("select host(inet_server_addr()) host,current_database() db, md5(prosrc) finish from pg_proc where oid='farm_v2_rewards.finish_double_harvest(text,text,text,integer)'::regprocedure")).rows[0],
 {host:"127.0.0.1",db:"farm_v2_neon_fixture",finish:"dd6f6e070f9f8ffc6b023fa8bed38256"});
const t=Date.now()-3600000, now=new Date(t), planted=t-7200000;
const stock=stampFarmHarvestBatch(createEmptyFarmWarehouse(),{landId:1,plantedAt:planted},0,16);
for(const actor of [u,other]){
 await q("insert into auth.users(id) values($1)",[actor]);
 await q("insert into core.users(auth_user_id,status) values($1,'active')",[actor]);
 await q("select public.core_wallet_get_or_create($1)",[actor]);
 await q("insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,$3,'{}','{}')",[actor,stock,createMissionState(t)]);
 await q("insert into public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at) values($1,1,true,'MATURE',3,$2)",[actor,new Date(planted)]);
}
await q("insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values($1,'double_harvest',1)",[u]);
await q("insert into public.farm_v2_mutation(user_id,request_id,action) values($1,'qa-arm-1','TALISMAN:double_harvest:1')",[u]);
await q("select farm_v2_rewards.arm_double_harvest($1,'qa-arm-1',1)",[u]);
await q("update public.farm_v2_mutation set response=$2,transaction_state='COMPLETED' where user_id=$1 and request_id='qa-arm-1'",[u,{successful:true}]);
globalThis.fetch=async(resource,opts)=>{
 const url=new URL(resource instanceof Request?resource.url:String(resource));
 if(url.origin===origin){assert.equal(url.pathname,"/api/replit/farm-v2/identity");
 assert.equal(new Headers(opts?.headers).get("x-vercel-trusted-oidc-idp-token"),oidc);
 const token=JSON.parse(String(opts?.body)).launchToken;
 const actor=[...tokens].find(([,v])=>v===token)?.[0];
 return actor?Response.json({userId:actor,appId:"qiankun-futian"}):Response.json({error:"invalid"},{status:401});}
 if(url.protocol==="http:"&&url.hostname==="127.0.0.1")return original(resource,opts);
 throw Error("UNEXPECTED_TEST_NETWORK_TARGET")
};
const route="/qa-only/farm/v2/lands/:landId/harvest";
const mutation="public.farm_v2_mutation";
app.post(route,requireFarmV2LaunchIdentity,async(req,res)=>{
 const actor=String(res.locals.authenticatedUserId??""), id=String(req.header("x-request-id")??"").trim();
 if(!actor||!res.locals.launchToken)return res.status(401).json({error:"AUTH_REQUIRED"});
 if(!id)return res.status(400).json({error:"REQUEST_ID_REQUIRED"});
 if(req.params.landId!=="1")return res.status(400).json({error:"INVALID_FARM_LAND_ID"});
 const c=await pool.connect(), dialect=new PgDialect();
 try{
 await c.query("begin");
 await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[actor+":"+id]);
 const previous=(await c.query("select response from "+mutation+" where user_id=$1 and request_id=$2",[actor,id])).rows[0];
 if(previous){await c.query("commit");return res.set("Cache-Control","no-store").json(readPublicFarmReceipt(previous.response));}
 await c.query("insert into public.farm_v2_mutation(user_id,request_id,action) values($1,$2,'HARVEST:1')",[actor,id]);
 const player=(await c.query("select warehouse_state,mission_state from public.farm_v2_player_state where user_id=$1 for update",[actor])).rows[0];
 const plot=(await c.query("select * from public.farm_v2_land where user_id=$1 and land_id=1 for update",[actor])).rows[0];
 const row={warehouse:player.warehouse_state,missions:player.mission_state,version:plot.version,
  land:{landId:1,plantedAt:plot.planted_at?.getTime()??null,maturesAt:plot.matures_at?.getTime()??null,plantedQuantity:plot.planted_quantity,accessActive:plot.access_active,lifecycle:plot.lifecycle}};
 const tx={execute:async(sql)=>{const rendered=dialect.sqlToQuery(sql);return c.query(rendered.sql,[...rendered.params]);}};
 const verified=await manualHarvest0051Inputs(tx,{userId:actor,landId:1,petState:null,lastReconciled:0,now,warehouse:row.warehouse,plantedAt:row.land.plantedAt});
 const settled=executeOwnerHarvest0051({state:row,firstFarmEnteredAt:t-1000,now:t,...verified});
 const {result,evidence}=await finalizeFarmV2ManualHarvest0051(tx,{userId:actor,landId:1,requestId:id,now,lockedVersion:row.version,settled},{
  writeLand:async (next,v)=>(await c.query("update public.farm_v2_land set lifecycle=$1,planted_quantity=$2,planted_at=null,matures_at=null,version=version+1 where user_id=$3 and land_id=1 and version=$4",[next.lifecycle,next.plantedQuantity,actor,v])).rowCount,
  writePlayer:async (warehouse,missions)=>{await c.query("update public.farm_v2_player_state set warehouse_state=$1,mission_state=$2 where user_id=$3",[warehouse,missions,actor]);}
 },e=>settledHarvestRank(e.userId,e.requestId,e.occurredAt,e.part,e.landId,e.creditedQuantity,e.newcomerExtraQuantity),{FARM_V2_TALISMAN_ENABLED:"1"});
 const response=attachRankEarnings(result,[evidence as ReturnType<typeof settledHarvestRank>]);
 const stored=await writeFarmReceipt(response,()=>c.query("select pg_advisory_xact_lock_shared(1712211002,17408)"));
 await c.query("update "+mutation+" set response=$3,transaction_state='COMPLETED' where user_id=$1 and request_id=$2",[actor,id,stored]);
 if(id==="force-rollback")throw Error("fixture rollback");
 await c.query("commit");
 return res.set("Cache-Control","no-store").json(response);
 }catch(e){await c.query("rollback");return res.status(409).json({error:e.code??e.message});}
 finally{c.release();}
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const bound=server.address();assert(bound&&typeof bound!=="string");
async function call(id,actor){
 const headers={};if(id)headers["x-request-id"]=id;if(actor)headers.authorization="Bearer "+tokens.get(actor);
 const r=await fetch("http://127.0.0.1:"+bound.port+"/qa-only/farm/v2/lands/1/harvest",{method:"POST",headers});
 return {status:r.status,body:await r.json(),cache:r.headers.get("cache-control")};
}
assert.equal((await call("shared-key")).status,401);
assert.equal((await call(null,u)).body.error,"REQUEST_ID_REQUIRED");
assert.equal((await call("force-rollback",u)).body.error,"fixture rollback");
assert.equal((await q("select count(*)::int n from "+mutation+" where user_id=$1 and request_id='force-rollback'",[u])).rows[0].n,0);
assert.equal((await q("select count(*)::int n from public.farm_v2_double_harvest_arm where user_id=$1",[u])).rows[0].n,1);
const first=await call("shared-key",u);
assert.equal(first.status,200);assert.equal(first.body.creditedQuantity,21);assert.equal(first.body.harvestCarry.carryOut,48);
assert.deepEqual(await call("shared-key",u),first);
const second=await call("shared-key",other);
assert.equal(second.status,200);assert.equal(second.body.creditedQuantity,18);
for(const [actor,expected,rank] of [[u,21,60],[other,18,30]]){
 const row=(await q("select warehouse_state from public.farm_v2_player_state where user_id=$1",[actor])).rows[0];
 assert.equal(row.warehouse_state.crops[1],expected);
 const receipt=(await q("select response from "+mutation+" where user_id=$1 and request_id='shared-key'",[actor])).rows[0].response;
 assert.equal(receipt._farmRankEarningsV1[0].points,rank);
 assert.equal((await call("shared-key",actor)).body._farmRankEarningsV1,undefined);
}
assert.equal((await q("select count(*)::int n from public.farm_v2_double_harvest_arm where user_id=$1",[u])).rows[0].n,0);
console.log("PASS historical armed HTTP compatibility: true public pending mutation + locked land + original arm/finish, rollback restores arm, 21 vs 18 crops, replay once and no private leak. Historical only.");
}finally{server.closeAllConnections();server.close();globalThis.fetch=original;await pool.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
