import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {once} from "node:events";
import express from "express";
import pg from "pg";
import { requireFarmV2LaunchIdentity } from "../src/middlewares/farm-v2-launch-auth";
import { gateFarmV2RankRead, registerFarmV2RankReadRoutes } from "../src/lib/farm-v2-rank-read";
import { createFarmV2RankProductionRead } from "../src/lib/farm-v2-rank-production-read";

test("0051 HTTP readers against exact 0026 SQL on disposable loopback PostgreSQL", async (t) => {
  const port = Number(process.env.FARM_RANK_0026_PORT);
  const password = process.env.FARM_RANK_0026_RUNTIME_PW;
  const database = "farm_rank_0026_disposable";
  assert(process.env.FARM_RANK_0026_RUNNER === "disposable-loopback" && Number.isInteger(port) && port>1023 && port<=65535 && password, "isolated runner required");
  const user = "aa130000-0000-4000-8000-000000000001";
  const other = "aa130000-0000-4000-8000-000000000002";
  const pool = new pg.Pool({host:"127.0.0.1",port,database,user:"farm_v2_runtime",password,options:"-c default_transaction_read_only=on"});
  t.after(()=>pool.end());
  const binding = (await pool.query("select current_database() db, host(inet_server_addr()) ip, current_user role, current_setting('transaction_read_only') mode, public.rank_0026_disposable_marker() marker")).rows[0];
  assert.deepEqual(binding,{db:database,ip:"127.0.0.1",role:"farm_v2_runtime",mode:"on",marker:"rank-0026-disposable-only"});
  for(const q of ["select * from farm_v2_rank.score_events","select * from farm_v2_rank.reward_outbox","select * from farm_v2_rank.achievements"])
    await assert.rejects(pool.query(q),(e:any)=>e.code==="42501");
  const calls:string[]=[];
  const productionSeam=process.env.FARM_RANK_0026_TEST_ATTESTED_ROUTE==="1";
  const readSettings:Record<string,string|undefined>=productionSeam?{VERCEL_ENV:"production",FARM_V2_RANK_READ_PRODUCTION:"1"}:
    {VERCEL_ENV:"preview",FARM_V2_RANK_READ_PREVIEW:"1"};
  if(productionSeam) {
    for(const [key,sig] of [
      ["FARM_V2_RANK_BOARD_0026_SHA256","public.farm_v2_rank_read_board(uuid,text,text,text)"],
      ["FARM_V2_RANK_PEAK_0026_SHA256","public.farm_v2_rank_read_peak(uuid,text,bigint)"],
    ]) {
      const {rows}=await pool.query("select pg_get_functiondef(to_regprocedure($1)) as definition",[sig]);
      assert.equal(rows.length,1);
      assert.equal(typeof rows[0].definition,"string");
      readSettings[key]=createHash("sha256").update(rows[0].definition).digest("hex");
    }
  }
  const app=express(),router=express.Router();
  router.use("/farm/v2/rankings",gateFarmV2RankRead(()=>readSettings));
  // Genuine Farm identity middleware and OIDC target checks; only the Core
  // identity assertion is synthetic and the test forbids all other network.
  const tokens=new Map([[user,"fvs1."+randomBytes(32).toString("base64url")],[other,"fvs1."+randomBytes(32).toString("base64url")]]);
  const bind="https://rank-0026-local.invalid";
  const keys=["PLATFORM_BASE_URL","VERCEL_ENV","VERCEL_OIDC_TOKEN","FARM_V2_BRIDGE_SHARED_SECRET","REPLIT_APP_SHARED_SECRET","FARM_V2_PLATFORM_AUTOMATION_SECRET"] as const;
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  t.after(()=>{for(const k of keys){if(previous[k]===undefined){delete process.env[k]}else{process.env[k]=previous[k]}}});
  const enc=(x:object)=>Buffer.from(JSON.stringify(x)).toString("base64url");
  const oidc=enc({alg:"HS256",typ:"JWT"})+"."+enc({iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600})+".c3ludGhldGlj";
  const shared=randomBytes(16).toString("hex");
  process.env.PLATFORM_BASE_URL=bind; process.env.VERCEL_ENV="preview";
  process.env.VERCEL_OIDC_TOKEN=oidc; process.env.FARM_V2_BRIDGE_SHARED_SECRET=shared;
  process.env.REPLIT_APP_SHARED_SECRET=shared;process.env.FARM_V2_PLATFORM_AUTOMATION_SECRET="";
  const realFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=realFetch});
  globalThis.fetch=async (resource,opts)=>{
    const url=new URL(resource instanceof Request ? resource.url : String(resource));
    if(url.origin===bind){
      assert.equal(url.pathname,"/api/replit/farm-v2/identity");
      assert.equal(opts?.method,"POST");
      const h=new Headers(opts?.headers);
      assert.equal(h.get("x-vercel-trusted-oidc-idp-token"),oidc);
      assert([...h.values()].includes(shared));
      const j=JSON.parse(String(opts?.body));assert.equal(j.farmV2,true);
      const row=[...tokens].find(([,token])=>j.launchToken===token);
      return row?Response.json({userId:row[0],appId:"qiankun-futian"}):Response.json({error:"invalid"},{status:401});
    }
    if(url.protocol==="http:" && url.hostname==="127.0.0.1")return realFetch(resource,opts);
    throw new Error("UNEXPECTED_TEST_NETWORK_TARGET");
  };
  router.use("/farm/v2",requireFarmV2LaunchIdentity);
  const direct:Parameters<typeof registerFarmV2RankReadRoutes>[1]=async(sql,values)=>{
    assert.match(sql,/^SELECT public\.farm_v2_rank_read_(board|peak)\(/);
    calls.push(sql);
    return (await pool.query(sql,[...values])).rows[0]?.result;
  };
  const attested=createFarmV2RankProductionRead(()=>pool.connect(),async()=>{throw Error("PREVIEW_FALLBACK_NOT_ALLOWED");},()=>readSettings);
  registerFarmV2RankReadRoutes(router,productionSeam?async(sql,values)=>{
    calls.push(sql);
    return attested(sql,values);
  }:direct);
  app.use("/api",router);
  const server=createServer(app);
  t.after(()=>{server.closeAllConnections();server.close()});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const bound=server.address();assert(bound && typeof bound!=="string");
  const get=async (path:string,viewer?:string) => {
    const r=await fetch(`http://127.0.0.1:${bound.port}/api/farm/v2/rankings/${path}`,{headers:viewer ? {authorization:"Bearer "+(tokens.get(viewer)??viewer)} : {}});
    assert.equal(r.headers.get("cache-control"),"private, no-store");
    const body=await r.json();assert(!JSON.stringify(body).includes("aa130000"));
    return [r.status,body] as const;
  };
  assert.deepEqual(await get("week/harvest?cycle=closed-w1"),[401,{error:"MISSING_LAUNCH_TOKEN"}]);
  assert.deepEqual(await get("week/harvest?cycle=closed-w1&cycle=closed-w1",user),[404,{error:"FARM_RANK_NOT_FOUND"}]);
  assert.deepEqual(await get("week/harvest?cycle=closed-w1","fvs1."+randomBytes(32).toString("base64url")),[401,{error:"INVALID_LAUNCH_IDENTITY"}]);
  assert.equal(calls.length,0);
  const [ok, board]=await get("week/harvest?cycle=closed-w1",user);
  assert.equal(ok,200);
  assert.equal(board.period.key,"closed-w1"); assert.equal(board.period.settled,true);
  assert.equal(board.personal.place,1);assert.equal(board.personal.score,"21000");
  assert.deepEqual(board.slots[0],{place:1,minimum:"20000",score:"21000",vacant:false,mine:true});
  assert.equal((await get("week/harvest?cycle=closed-w1",other))[1].slots[0].mine,false);
  assert.deepEqual(await get("week/harvest?cycle=unsettled-w2",user),[404,{error:"FARM_RANK_NOT_FOUND"}]);
  assert.deepEqual(await get("season/harvest?cycle=closed-w1",user),[404,{error:"FARM_RANK_NOT_FOUND"}]);
  const [peakOk,peak]=await get("peak/farm_complete",user);
  assert.equal(peakOk,200); assert.equal(peak.achievement,"farm_complete");
  assert.equal(peak.entries.length,20); assert.equal(peak.next,"20");
  assert.deepEqual(peak.entries[0],{place:"1",mine:true});
  assert.deepEqual(peak.entries[1],{place:"2",mine:false});
  assert.equal(peak.mine.place,"1"); assert.equal(typeof peak.mine.earnedAt,"string");
  assert(peak.entries.every((e:Record<string,unknown>)=>JSON.stringify(Object.keys(e).sort())==='["mine","place"]'));
  const [next,after]=await get("peak/farm_complete?after=20",user);
  assert.equal(next,200); assert.deepEqual(after.entries,[{place:"21",mine:false}]);assert.equal(after.next,null);
  const [beyond,finished]=await get("peak/farm_complete?after=9223372036854775807",user);
  assert.equal(beyond,200);assert.deepEqual(finished.entries,[]);
  if(productionSeam){
    readSettings.FARM_V2_RANK_PEAK_0026_SHA256="0".repeat(64);
    assert.deepEqual(await get("peak/farm_complete",user),[503,{error:"FARM_RANK_READ_UNAVAILABLE"}]);
    assert.deepEqual(await get("week/harvest?cycle=closed-w1",user),[503,{error:"FARM_RANK_READ_UNAVAILABLE"}]);
  }
});
