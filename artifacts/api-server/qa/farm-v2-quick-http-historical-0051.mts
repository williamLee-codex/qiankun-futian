import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import express from "express";
import pg from "pg";
import {PgDialect} from "drizzle-orm/pg-core";
import {requireFarmV2LaunchIdentity} from "../src/middlewares/farm-v2-launch-auth";
import {manualHarvest0051Inputs} from "../src/lib/farm-v2-harvest-input-0051";
import {coordinateQuickFarmV2Harvest0051} from "../src/lib/farm-v2-quick-harvest-0051";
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
const stock=stampFarmHarvestBatch(createEmptyFarmWarehouse(),{landId:2,plantedAt:planted},0,16);
for(const actor of [u,other]){
 await q("insert into auth.users(id) values($1)",[actor]);
 await q("insert into core.users(auth_user_id,status) values($1,'active')",[actor]);
 await q("select public.core_wallet_get_or_create($1)",[actor]);
 await q("insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,$3,'{}','{}')",[actor,stock,createMissionState(t)]);
 await q("insert into public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at) values($1,2,true,'MATURE',3,$2),($1,6,true,'MATURE',3,$2)",[actor,new Date(planted)]);
}
await q("insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values($1,'double_harvest',1)",[u]);
await q("insert into public.farm_v2_mutation(user_id,request_id,action) values($1,'qa-arm-1','TALISMAN:double_harvest:2')",[u]);
await q("select farm_v2_rewards.arm_double_harvest($1,'qa-arm-1',2)",[u]);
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
const route="/qa-only/farm/v2/quick-actions";
const mutation="public.farm_v2_mutation";
app.post(route,requireFarmV2LaunchIdentity,async(req,res)=>{
 const actor=String(res.locals.authenticatedUserId??""), id=String(req.header("x-request-id")??"").trim();
 if(!actor||!res.locals.launchToken)return res.status(401).json({error:"AUTH_REQUIRED"});
 if(!id)return res.status(400).json({error:"REQUEST_ID_REQUIRED"});

 const c=await pool.connect(), dialect=new PgDialect();
 try{
 await c.query("begin");
 await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[actor+":"+id]);
 const previous=(await c.query("select response from "+mutation+" where user_id=$1 and request_id=$2",[actor,id])).rows[0];
 if(previous){await c.query("commit");return res.set("Cache-Control","no-store").json(readPublicFarmReceipt(previous.response));}
 await c.query("insert into public.farm_v2_mutation(user_id,request_id,action) values($1,$2,'QUICK:harvest:start')",[actor,id]);
 const player=(await c.query("select warehouse_state,mission_state from public.farm_v2_player_state where user_id=$1 for update",[actor])).rows[0];
 const plots=(await c.query("select * from public.farm_v2_land where user_id=$1 and land_id in (2,6) order by land_id for update",[actor])).rows;
 const harvest=[2,6] as const;
 const lands=new Map(plots.map(plot=>[plot.land_id,{landId:plot.land_id,plantedAt:plot.planted_at?.getTime()??null,maturesAt:plot.matures_at?.getTime()??null,plantedQuantity:plot.planted_quantity,accessActive:plot.access_active,lifecycle:plot.lifecycle}]));
 const tx={execute:async(sql)=>{const rendered=dialect.sqlToQuery(sql);return c.query(rendered.sql,[...rendered.params]);}};
 const out=await coordinateQuickFarmV2Harvest0051(tx,{userId:actor,requestId:id,harvest,lands,warehouse:player.warehouse_state,missions:player.mission_state,firstFarmEnteredAt:t-1000,now:t},{
  readFixedYield:async()=> (await manualHarvest0051Inputs(tx,{userId:actor,landId:2,petState:null,lastReconciled:0,now,warehouse:player.warehouse_state,plantedAt:lands.get(2).plantedAt})).fixedSpiritYieldPercent,
  settle:executeOwnerHarvest0051,
  settledRank:e=>settledHarvestRank(e.userId,e.requestId,e.occurredAt,e.part,e.landId,e.creditedQuantity,e.newcomerExtraQuantity)
 },{FARM_V2_TALISMAN_ENABLED:"1"});
 for(const plot of plots) {
  const next=out.lands.get(plot.land_id);
  const update=await c.query("update public.farm_v2_land set lifecycle=$1,planted_quantity=$2,planted_at=null,matures_at=null,version=version+1 where user_id=$3 and land_id=$4 and version=$5",
   [next.lifecycle,next.plantedQuantity,actor,plot.land_id,plot.version+(id==="force-second-write"&&plot.land_id===6?1:0)]);
  if(update.rowCount!==1) throw Error("FARM_LAND_CONCURRENT_MODIFICATION:"+plot.land_id);
 }
 await c.query("update public.farm_v2_player_state set warehouse_state=$1,mission_state=$2 where user_id=$3",[out.warehouse,out.missions,actor]);
 const response=attachRankEarnings({harvested:harvest,sown:[],harvestCarry:out.harvestCarry,confirmation:null},out.rankings as ReturnType<typeof settledHarvestRank>[]);
 const stored=await writeFarmReceipt(response,()=>c.query("select pg_advisory_xact_lock_shared(1712211002,17408)"));
 await c.query("update "+mutation+" set response=$3,transaction_state='COMPLETED' where user_id=$1 and request_id=$2",[actor,id,stored]);
 await c.query("commit");
 return res.set("Cache-Control","no-store").json(response);
 }catch(e){await c.query("rollback");return res.status(409).json({error:e.code??e.message});}
 finally{c.release();}
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const bound=server.address();assert(bound&&typeof bound!=="string");
async function call(id,actor){
 const headers={};if(id)headers["x-request-id"]=id;if(actor)headers.authorization="Bearer "+tokens.get(actor);
 const r=await fetch("http://127.0.0.1:"+bound.port+"/qa-only/farm/v2/quick-actions",{method:"POST",headers});
 return {status:r.status,body:await r.json(),cache:r.headers.get("cache-control")};
}
assert.equal((await call("shared-key")).status,401);
assert.equal((await call(null,u)).body.error,"REQUEST_ID_REQUIRED");
const versions=async(actor)=>(await q("select land_id,version,lifecycle from public.farm_v2_land where user_id=$1 order by land_id",[actor])).rows;
const before=await versions(u);
assert.equal((await call("force-second-write",u)).body.error,"FARM_LAND_CONCURRENT_MODIFICATION:6");
assert.deepEqual(await versions(u),before);
assert.equal((await q("select count(*)::int n from "+mutation+" where user_id=$1 and request_id='force-second-write'",[u])).rows[0].n,0);
assert.equal((await q("select count(*)::int n from public.farm_v2_double_harvest_arm where user_id=$1",[u])).rows[0].n,1);
assert.equal((await q("select warehouse_state from public.farm_v2_player_state where user_id=$1",[u])).rows[0].warehouse_state.crops[2],0);
const first=await call("shared-key",u);
assert.equal(first.status,200);assert.deepEqual(first.body.harvested,[2,6]);
assert.deepEqual(first.body.harvestCarry.map(r=>[r.landId,r.creditedQuantity,r.carryOut]),[[2,21,48]]);
assert.deepEqual(await call("shared-key",u),first);
const second=await call("shared-key",other);
assert.equal(second.status,200);
assert.deepEqual(second.body.harvestCarry.map(r=>[r.landId,r.creditedQuantity,r.carryOut]),[[2,18,48]]);
for(const [actor,crops,points] of [[u,21,198],[other,18,99]]){
 const row=(await q("select warehouse_state from public.farm_v2_player_state where user_id=$1",[actor])).rows[0];
 assert.deepEqual([row.warehouse_state.crops[2],row.warehouse_state.crops[6]],[crops,18]);
 const receipts=(await q("select response,action,transaction_state from "+mutation+" where user_id=$1 and request_id='shared-key'",[actor])).rows;
 assert.equal(receipts.length,1);assert.equal(receipts[0].transaction_state,"COMPLETED");assert.equal(receipts[0].action,"QUICK:harvest:start");
 const entries=receipts[0].response._farmRankEarningsV1;
 assert.deepEqual(entries.map(e=>e.points),[points,2340]);assert.notEqual(entries[0].sourceKey,entries[1].sourceKey);
 assert.equal((await call("shared-key",actor)).body._farmRankEarningsV1,undefined);
 assert.deepEqual((await versions(actor)).map(p=>p.lifecycle),["EMPTY","EMPTY"]);
}
assert.equal((await q("select count(*)::int n from public.farm_v2_double_harvest_arm where user_id=$1",[u])).rows[0].n,0);
console.log("PASS quick [2,6] disposable HTTP + historical PostgreSQL: ordered per-land carry, one receipt, second CAS rollback restores first land/arm, replay and privacy.");
}finally{server.closeAllConnections();server.close();globalThis.fetch=original;await pool.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
