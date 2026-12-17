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
assert(password&&Number.isInteger(port)&&port>1023&&port<65536);
const pool=new pg.Pool({host:"127.0.0.1",port,password,user:"postgres",database:"earnings_0051_disposable"});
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
assert.deepEqual((await q("select public.earnings_disposable_marker() scope,host(inet_server_addr()) host,current_database() db")).rows[0],
 {scope:"earnings-0051-disposable-only",host:"127.0.0.1",db:"earnings_0051_disposable"});
const schema="f90mail_qa_rank", t=Date.now()-3600000, now=new Date(t);
assert.equal((await q("select to_regprocedure('farm_v2_rewards.finish_double_harvest(text,text,text,integer)') as procedure")).rows[0].procedure,null);
await q("create table public.qa_manual_fields (actor uuid primary key,version integer not null,land jsonb not null,warehouse jsonb not null,missions jsonb not null)");
await q("select "+schema+".define_period('week','fixture',$1,$2)",[new Date(t-6*86400000),new Date(t+86400000)]);
await q("select "+schema+".define_period('season','fixture',$1,$2)",[new Date(t-6*86400000),new Date(t+86400000)]);
await q("select "+schema+".set_control(true,false)");
await q("select "+schema+".set_earnings_import(true,$1)",[new Date(t-3600000)]);
const land={landId:1,plantedAt:t-7200000,maturesAt:t-1,plantedQuantity:3,accessActive:true,lifecycle:"MATURE"};
const stock=stampFarmHarvestBatch(createEmptyFarmWarehouse(),{...land,landId:1},0,16);
for(const actor of [u,other]){
 await q("select "+schema+".register_participant($1,false)",[actor]);
 await q("insert into public.qa_manual_fields values ($1,1,$2,$3,$4)",[actor,land,stock,createMissionState(t)]);
}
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
const mutation=schema+".farm_v2_mutation";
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
 const row=(await c.query("select * from public.qa_manual_fields where actor=$1 for update",[actor])).rows[0];
 const tx={execute:async(sql)=>{const rendered=dialect.sqlToQuery(sql);return c.query(rendered.sql,[...rendered.params]);}};
 const verified=await manualHarvest0051Inputs(tx,{userId:actor,landId:1,petState:null,lastReconciled:0,now,warehouse:row.warehouse,plantedAt:row.land.plantedAt});
 const settled=executeOwnerHarvest0051({state:row,firstFarmEnteredAt:t-1000,now:t,...verified});
 const {result,evidence}=await finalizeFarmV2ManualHarvest0051(tx,{userId:actor,landId:1,requestId:id,now,lockedVersion:row.version,settled},{
  writeLand:async (next,v)=>(await c.query("update public.qa_manual_fields set land=$1,version=version+1 where actor=$2 and version=$3",[next,actor,v])).rowCount,
  writePlayer:async (warehouse,missions)=>{await c.query("update public.qa_manual_fields set warehouse=$1,missions=$2 where actor=$3",[warehouse,missions,actor]);}
 },e=>settledHarvestRank(e.userId,e.requestId,e.occurredAt,e.part,e.landId,e.creditedQuantity,e.newcomerExtraQuantity),id==="talisman-on"?{FARM_V2_TALISMAN_ENABLED:"1"}:{});
 const response=attachRankEarnings(result,[evidence as ReturnType<typeof settledHarvestRank>]);
 const stored=await writeFarmReceipt(response,()=>c.query("select pg_advisory_xact_lock_shared(1712211002,17408)"));
 await c.query("insert into "+mutation+"(user_id,request_id,action,response,transaction_state) values($1,$2,'HARVEST:1',$3,'COMPLETED')",[actor,id,stored]);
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
assert.match((await call("talisman-on",u)).body.error,/^(3F000|42883)$/);
assert.equal((await call("force-rollback",u)).body.error,"fixture rollback");
assert.equal((await q("select count(*)::int n from "+mutation)).rows[0].n,0);
assert.equal((await q("select version from public.qa_manual_fields where actor=$1",[u])).rows[0].version,1);
const first=await call("shared-key",u);
assert.equal(first.status,200);assert.equal(first.cache,"no-store");assert.equal(first.body.creditedQuantity,18);
assert.equal(first.body.harvestCarry.carryOut,48);
assert.equal((await call("shared-key",u)).body._farmRankEarningsV1,undefined);
const miss=await call("shared-key",other);assert.equal(miss.status,200);
assert.equal((await q("select count(*)::int n from "+mutation+" where request_id='shared-key'")).rows[0].n,2);
for(const actor of [u,other]){
 const row=(await q("select version,warehouse from public.qa_manual_fields where actor=$1",[actor])).rows[0];
 assert.equal(row.version,2);assert.equal(row.warehouse.crops[1],18);
 const run=async()=>(await q("select "+schema+".import_earnings_receipt($1,'shared-key') result",[actor])).rows[0].result;
 assert.equal(await run(),"imported");assert.equal(await run(),"already_handled");
}
const scores=(await q("select member_id,points::int points from "+schema+".score_events order by member_id")).rows;
assert.deepEqual(scores,[{member_id:u,points:30},{member_id:other,points:30}]);
console.log("PASS disposable QA-only HTTP: genuine launch middleware + synthetic identity, exact core, rollback/replay, cross-actor isolation, original import; spirit and talisman off. Armed SQL absent and explicitly errors.");
}finally{server.closeAllConnections();server.close();globalThis.fetch=original;await pool.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
