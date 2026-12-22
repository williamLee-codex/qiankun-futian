import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {test} from "node:test";
registerHooks({resolve(specifier,context,next){
 if(specifier==="./farm-v2-terrace-query" && context.parentURL?.endsWith("/farm-v2-terrace-chest.ts"))return next(specifier+".ts",context);
 return next(specifier,context);
}});
const {mountFarmTerraceChest}=await import("../../artifacts/api-server/src/routes/farm-v2-terrace-chest.ts");
const path="/farm/v2/terrace/chests", actor="d4000000-0000-4000-8000-000000000010";
const keys=["VERCEL_ENV","FARM_V2_TERRACE_CHEST_ENABLED","FARM_V2_TERRACE_CHEST_NATIVE_ONLY","FARM_V2_TERRACE_CHEST_NATIVE_SHA256"];
test("ported hosted chest never falls back to stage and accepts only matching hosted route",async()=>{
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])), trace=[], handlers={}, definition="native pair";
 const pool={
  query:async()=>{trace.push("stage fallback");throw Error("unexpected fallback");},
  connect:async()=>{trace.push("connect");return {
   async query(sql){trace.push(sql);if(sql.includes("pg_get_functiondef"))return {rows:[{definition,ready:true}]};
    if(sql.includes("read_mine"))return {rows:[{result:{status:"ok",sealed:{F:1}}}]};
    assert.ok(["BEGIN ISOLATION LEVEL READ COMMITTED","ROLLBACK"].includes(sql),sql);return {rows:[]};},
   release:()=>trace.push("release")
  };}
 };
 mountFarmTerraceChest({get:(p,h)=>{assert.equal(p,path);handlers.GET=h;},post:(p,h)=>{assert.equal(p,path);handlers.POST=h;}},pool);
 async function get(query={}){
  const out={statusCode:200,locals:{authenticatedUserId:actor,authenticatedAppId:"qiankun-futian"},status(code){this.statusCode=code;return this;},json(body){this.body=body;},setHeader(){}};
  await handlers.GET({method:"GET",path,query},out,()=>{});return out;
 }
 try{
  process.env.VERCEL_ENV="production";delete process.env.FARM_V2_TERRACE_CHEST_NATIVE_ONLY;delete process.env.FARM_V2_TERRACE_CHEST_NATIVE_SHA256;delete process.env.FARM_V2_TERRACE_CHEST_ENABLED;
  assert.equal((await get()).statusCode,503);assert.deepEqual(trace,[]);
  process.env.FARM_V2_TERRACE_CHEST_ENABLED="1";assert.equal((await get()).statusCode,503);assert.deepEqual(trace,[],"pin required before either pool.query or pool.connect");
  process.env.FARM_V2_TERRACE_CHEST_NATIVE_SHA256=createHash("sha256").update(definition).digest("hex");
  assert.equal((await get({path:"farm/v2/terrace/grid"})).statusCode,400);assert.deepEqual(trace,[]);
  const res=await get({path:"farm/v2/terrace/chests"});assert.equal(res.statusCode,200);assert.deepEqual(res.body,{status:"ok",sealed:{F:1,L:0,X:0}});
  assert.ok(trace[2].includes("farm_v2_terrace_sealed_private"));assert.ok(trace[2].includes("opened_evidence"));
  assert.deepEqual(trace.slice(-2),["ROLLBACK","release"]);
 }finally{for(const k of keys)saved[k]===undefined?delete process.env[k]:process.env[k]=saved[k];}
});
