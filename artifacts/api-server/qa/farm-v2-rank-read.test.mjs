import test from "node:test";
import assert from "node:assert/strict";
import {
  farmRankUrlQuery, parseFarmV2PeakRead, parseFarmV2RankRead, rankReadPreviewAllowed,
  registerFarmV2RankReadRoutes, gateFarmV2RankRead,
  runFarmV2PeakRead, runFarmV2RankRead,
} from "../src/lib/farm-v2-rank-read.ts";

const uid = "12345678-1234-1234-abcd-123456789abc";
const bad = {status:404,body:{error:"FARM_RANK_NOT_FOUND"}};
test("requires both exact Preview settings; gate before auth is no-store", () => {
  for (const env of [{}, {VERCEL_ENV:"production",FARM_V2_RANK_READ_PREVIEW:"1"},
    {VERCEL_ENV:"preview",FARM_V2_RANK_READ_PREVIEW:"true"}, {VERCEL_ENV:"preview"}])
    assert.equal(rankReadPreviewAllowed(env),false);
  assert.equal(rankReadPreviewAllowed({VERCEL_ENV:"preview",FARM_V2_RANK_READ_PREVIEW:"1"}),true);
  const h = response();
  let next = 0;
  gateFarmV2RankRead(() => ({VERCEL_ENV:"production",FARM_V2_RANK_READ_PREVIEW:"1"}))({},h,()=>next++);
  assert.equal(next,0);
  assert.equal(h.headers["Cache-Control"],"private, no-store");
  assert.equal(h.code,404);
  assert.deepEqual(h.payload,{error:"FARM_RANK_READ_DISABLED"});
  const r = response();
  gateFarmV2RankRead(() => ({VERCEL_ENV:"preview",FARM_V2_RANK_READ_PREVIEW:"1"}))({},r,()=>next++);
  assert.equal(next,1);
  assert.equal(r.headers["Cache-Control"],"private, no-store");
});
test("query parser does not accept duplicate, nested or unknown options", () => {
  let q = farmRankUrlQuery("/board?cycle=a&cycle=b");
  assert.equal(Object.getPrototypeOf(q), null);
  assert.deepEqual(q.cycle,["a","b"]);
  assert.equal(parseFarmV2RankRead("week","total",q),null);
  for(const suffix of ["?cycle%5B%5D=a","?viewer="+uid,"?__proto__=a","?cycle=","?cycle=two%20words","?cycle="+"x".repeat(51)])
    assert.equal(parseFarmV2RankRead("week","total",farmRankUrlQuery("/board"+suffix)),null);
  assert.equal(parseFarmV2RankRead("week","practice",{}),null);
  assert.deepEqual(parseFarmV2RankRead("season","practice",{}),{kind:"season",board:"practice",cycle:null});
  assert.deepEqual(parseFarmV2RankRead("week","merit",farmRankUrlQuery("/board?cycle=wk_2026-50")),{kind:"week",board:"merit",cycle:"wk_2026-50"});
  assert.equal(parseFarmV2RankRead("day","merit",{}),null);
  assert.equal(parseFarmV2RankRead("week","__proto__",{}),null);
});
test("peak cursor is bounded canonical postgres bigint; whitelist exact achievements", () => {
  assert.deepEqual(parseFarmV2PeakRead("farm_complete",{}),{achievement:"farm_complete",after:"0"});
  for(const after of ["-1","00","01","1e2","9223372036854775808","1.0",["1"]])
    assert.equal(parseFarmV2PeakRead("heaven_complete",{after}),null);
  assert.deepEqual(parseFarmV2PeakRead("all_formations",{after:"9223372036854775807"}),{achievement:"all_formations",after:"9223372036854775807"});
  assert.equal(parseFarmV2PeakRead("all_formations",farmRankUrlQuery("/peak?after=1&after=1")),null);
  assert.equal(parseFarmV2PeakRead("all_formations",{after:"1",limit:"10"}),null);
  assert.equal(parseFarmV2PeakRead("prototype",{}),null);
});
test("service binds only SELECT signatures, exact values, fail closed on object contract", async () => {
  const calls=[];
  const data={status:"settled",rows:[{score:0}]};
  const read=async(sql,values)=>{calls.push([sql,values]); return data;};
  const input={kind:"week",board:"total",cycle:null};
  assert.deepEqual(await runFarmV2RankRead(uid,input,read),{status:200,body:data});
  assert.deepEqual(await runFarmV2PeakRead(uid,{achievement:"all_beasts",after:"7"},read),{status:200,body:data});
  assert.deepEqual(calls,[
    ["SELECT public.farm_v2_rank_read_board($1::uuid,$2::text,$3::text,$4::text) AS result",[uid,"week","total",null]],
    ["SELECT public.farm_v2_rank_read_peak($1::uuid,$2::text,$3::bigint) AS result",[uid,"all_beasts","7"]]
  ]);
  assert.deepEqual(await runFarmV2RankRead("bad",input,()=>assert.fail("no read")), {status:401,body:{error:"INVALID_FARM_RANK_IDENTITY"}});
  assert.deepEqual(await runFarmV2RankRead(uid,input,async()=>null),bad);
  for(const o of [undefined,[],42,"",false])
    await assert.rejects(runFarmV2RankRead(uid,input,async()=>o),/FARM_RANK_READ_PROJECTION_UNAVAILABLE/);
});
function response(){
  return {headers:{},locals:{},setHeader(k,v){this.headers[k]=v;},
    status(code){this.code=code;return this;},json(payload){this.payload=payload;}};
}
test("mounts peak before generic; authenticated identity only; empty/malformed/DB throw stays closed",async()=>{
  const handlers=new Map();
  const r={get(path,fn){handlers.set(path,fn);}};
  let rows=[{result:{contract:"original-0051"}}], calls=[];
  registerFarmV2RankReadRoutes(r,async(sql,params)=>{calls.push([sql,params]);return rows[0]?.result;});
  assert.deepEqual([...handlers.keys()],["/farm/v2/rankings/peak/:achievement","/farm/v2/rankings/:kind/:board"]);
  const route=handlers.get("/farm/v2/rankings/:kind/:board");
  const args={params:{kind:"week",board:"total"},originalUrl:"/farm/v2/rankings/week/total?cycle=week_20"};
  let res=response();
  await route(args,res,assert.fail); assert.equal(res.code,401); assert.equal(calls.length,0);
  res=response();res.locals.authenticatedUserId=uid;
  await route({...args,originalUrl:args.originalUrl+"&viewer="+uid},res,assert.fail);
  assert.equal(res.code,404);assert.equal(calls.length,0);
  await route(args,res,assert.fail);assert.equal(res.code,200);assert.equal(calls.length,1);
  assert.deepEqual(calls[0][1],[uid,"week","total","week_20"]);
  rows=[{result:null}];
  await route(args,res,assert.fail);assert.equal(res.code,404);
  rows=[];
  let error;
  await route(args,res,(e)=>{error=e;});assert.match(String(error),/FARM_RANK_READ_PROJECTION_UNAVAILABLE/);
});
