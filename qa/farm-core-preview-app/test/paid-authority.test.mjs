import assert from "node:assert/strict";
import {test} from "node:test";
import {makePaidHandler} from "../lib/paid-authority.mjs";
const actor="ec9822ec-3b6d-4304-93c1-fbdb7925da80", op="ec9822ec-3b6d-4304-93c1-fbdb7925da81";
const token="fvs1."+"A".repeat(43); const shared="b".repeat(64);
const env={VERCEL_ENV:"preview",VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",
 VERCEL_GIT_COMMIT_REF:"xiaowei/farm-v2-core-paid-authority-20261216",
 FARM_V2_ENTRY_ENABLED:"1",FARM_V2_TEST_ACTOR_ID:actor,FARM_V2_BRIDGE_SHARED_SECRET:shared,
 SUPABASE_URL:"https://jfedyxmfnhghwvszsycg.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"sb_secret_synthetic_fixture"};
const body={launchToken:token,operationId:op,requestId:"qa-A",action:"HARVEST:1",phase:"begin"};
async function call(kind,value=body,options={}){
 const calls=[]; const e={...env,...options.env}; const response={};
 const fetcher=async(url,init)=>{
  const path=new URL(url).pathname;
  calls.push({path,body:init.body?JSON.parse(init.body):undefined});
  assert.equal(new URL(url).origin,env.SUPABASE_URL);
  if(path.endsWith("/farm_v2_use_session"))return Response.json({userId:options.identity??actor,appId:"qiankun-futian",expiresAt:new Date(Date.now()+60000).toISOString()});
  if(path.endsWith("/apps"))return Response.json([{id:"qiankun-futian",status:"available",launch_url:"https://isolated.test/farm-v2/"}]);
  if(path.endsWith("/farm_v2_begin_paid_operation"))return Response.json({operationId:options.op??op,effectivePaidCrystals:options.amount??"65"});
  if(path.endsWith("/farm_v2_effective_paid_crystals"))return Response.json(options.amount??"65");
  if(path.endsWith("/farm_v2_end_paid_operation"))return new Response(null,{status:204});
  throw Error("unexpected fetch");
 };
 await makePaidHandler(kind,e,fetcher)({method:"POST",body:value,headers:{"x-farm-v2-shared-secret":options.secret??shared}},
  {setHeader(){},status(status){response.status=status;return this;},json(payload){response.body=payload;return this;}});
 return {...response,calls};
}
test("begin uses only pooled real RPC contract and the verified identity",async()=>{
 const r=await call("authorization");
 assert.equal(r.status,200);
 assert.deepEqual(r.body,{operationId:op,effectivePaidCrystals:65});
 assert.deepEqual(r.calls.at(-1).body,{p_user_id:actor,p_operation_id:op,p_request_id:"qa-A",p_action:"HARVEST:1"});
});
test("paid-value reads the canonical RPC with the verified subject",async()=>{
 const r=await call("paid-value",{launchToken:token});
 assert.equal(r.status,200);
 assert.equal(r.body.effectivePaidCrystals,65);
 assert.deepEqual(r.calls.at(-1).body,{p_core_user_id:actor});
});
test("preview gate and authority identity both fail closed",async()=>{
 for(const [opts,status] of [[{env:{VERCEL_ENV:"production"}},404],[{env:{FARM_V2_ENTRY_ENABLED:"0"}},503],[{secret:"c".repeat(64)},401],[{identity:op},403]]){
  const r=await call("authorization",body,opts);
  assert.equal(r.status,status);
  assert(!r.calls.some(x=>x.path.includes("paid")));
 }
});
test("alternate subject and caller-supplied amounts are rejected before database use",async()=>{
 for(const extra of [{userId:op},{effectivePaidCrystals:999}]){
  const r=await call("authorization",{...body,...extra});
  assert.equal(r.status,400);
  assert.equal(r.calls.length,0);
 }
});
test("nonmatching operation or out-of-range qualification cannot authorize",async()=>{
 for(const o of [{op:actor},{amount:"2147483648"}])assert.equal((await call("authorization",body,o)).status,503);
});
test("end still cleans up a scoped permit with entry disabled",async()=>{
 const r=await call("authorization",{...body,phase:"end"},{env:{FARM_V2_ENTRY_ENABLED:"0"}});
 assert.equal(r.status,200);
 assert.deepEqual(r.body,{settled:true});
 assert.deepEqual(r.calls.at(-1).body,{p_user_id:actor,p_operation_id:op});
});
