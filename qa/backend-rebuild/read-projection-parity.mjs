import assert from "node:assert/strict";
import {once} from "node:events";
import {pathToFileURL} from "node:url";
const [oldPath,newPath]=process.argv.slice(2);
for(const k of Object.keys(process.env))if(/^(PG|FARM_|VERCEL_|REPLIT_|DATABASE_URL|PLATFORM_BASE_URL)/.test(k))delete process.env[k];
Object.assign(process.env,{NODE_ENV:"production",DATABASE_URL:"postgres://qa:qa@inventory.invalid:1/farm_v2_contract_inventory",
 FARM_DB_CONNECTION_MODE:"direct",PLATFORM_BASE_URL:"http://127.0.0.1:1",REPLIT_APP_SHARED_SECRET:"synthetic-qa",
 FARM_V2_ENTRY_ENABLED:"1",FARM_V2_IDENTITY_CACHE_ENABLED:"0"});
const actor="10000000-0000-4000-8000-000000000001";
const friends=Array.from({length:5},(_,i)=>({id:"20000000-0000-4000-8000-00000000000"+i}));
let roster=friends;
const nativeFetch=globalThis.fetch;
globalThis.fetch=async function(url,options){
 const u=new URL(url);
 if(u.origin==="http://127.0.0.1:1"){
  assert.equal(options.method,"POST");
  const h=new Headers(options.headers);
  assert.equal(h.get("x-replit-shared-secret"),"synthetic-qa");
  if(u.pathname.endsWith("/identity")||u.pathname.endsWith("/validate"))
   return Response.json({userId:actor,appId:"qiankun-futian",expiresAt:"2099-01-01T00:00:00Z"});
  if(u.pathname.endsWith("/friends"))return Response.json({friends:roster});
  throw new Error("Unexpected authority endpoint "+u.pathname);
 }
 throw new Error("Only the configured Core fixture can be queried");
};
async function observe(file){
 const app=(await import(pathToFileURL(file).href)).default;
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port+"/api/farm/v2";
 const token="fvs1."+"a".repeat(43);
 async function get(path,credential){
  const res=await nativeFetch(root+path,{headers:credential?{authorization:"Bearer "+credential}:{}});
  const body=await res.json();
  return {code:res.status,cache:res.headers.get("cache-control"),body};
 }
 try{
  const anonymous=await get("/bonuses");
  roster=friends;
  const valid=await get("/bonuses",token);
  roster=[{id:actor}];
  const invalid=await get("/bonuses",token);
  process.env.FARM_V2_RELEASED_ROSTER_STATUS="0";
  const rosterOff=await get("/friends/status?ids="+friends[0].id,token);
  process.env.FARM_V2_RELEASED_ROSTER_STATUS="1";
  const rosterLegacy=await get("/friends/status?ids="+friends[0].id,"legacy-token");
  return {anonymous,valid,invalid,rosterOff,rosterLegacy};
 }finally{await new Promise(r=>server.close(r));}
}
const old=await observe(oldPath), next=await observe(newPath);
assert.deepEqual(next,old);
assert.equal(next.anonymous.code,401);
assert.equal(next.valid.code,200);
assert.equal(next.valid.body.fieldBonusSources.friendship.growthPercent,1);
assert.equal(next.valid.body.fieldBonusSources.friendship.applied,false);
assert.equal(next.invalid.code,503);
assert.equal(next.rosterOff.code,404);
assert.equal(next.rosterLegacy.code,401);
console.log("PAIR PARITY PASS (0051 vs rebuild)", JSON.stringify(next));
