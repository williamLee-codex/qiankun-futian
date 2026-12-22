const assert=require("node:assert/strict"),test=require("node:test"),fs=require("node:fs"),vm=require("node:vm");
const ts=require(process.env.CORE_PROOF_TS);
const src=fs.readFileSync("artifacts/qiankun-farm/src/game/v2/farmReleasedFriendBatchTransport.ts","utf8");
const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.deepEqual(out.diagnostics,[]);
const exp={};vm.runInNewContext(out.outputText,{exports:exp});
const make=exp.makeReleasedFriendBatchTransport;
const id="00000000-0000-4000-8000-000000000001", type="ASSIST";
const reply=(s,b)=>Response.json(b,{status:s});
test("closed, normal missing, legacy proof and bad identity cannot submit",async()=>{
 for(const response of [
  [404,{error:"FRIEND_BATCH_NOT_ENABLED"}],
  [404,{error:"FRIEND_BATCH_RECEIPT_NOT_FOUND"}],
  [401,{error:"INVALID_LAUNCH_IDENTITY",batchReady:true}],
  [404,{error:"FARM_PROOF_ROUTE",batchReady:true}]
 ]){
  const calls=[];
  const t=make(async (_,m)=>{calls.push(m);return reply(...response);});
  assert.equal((await t.submit(type,id)).status,"unavailable");
  assert.deepEqual(calls,["GET"]);
 }
});
test("attested fresh GET permits only the matching real POST and retries use the same ID",async()=>{
 const seen=[];
 const t=make(async(p,m,k)=>{
  seen.push([p,m,k]);
  if(m==="GET")return reply(404,{error:"FRIEND_BATCH_RECEIPT_NOT_FOUND",batchReady:true});
  return reply(200,{status:"complete",successful:1,skipped:0,pending:0});
 });
 const a=t.submit(type,id), b=t.submit(type,id);
 assert.equal(a,b);
 assert.equal((await a).status,"complete");
 assert.deepEqual(seen,[["farm/v2/friends/assist-all","GET",id],["farm/v2/friends/assist-all","POST",id]]);
});
test("receipt recheck never mutates a completed request and malformed GET fails closed",async()=>{
 for(const counts of [{status:"complete",successful:1,skipped:0,pending:0},{status:"pending",successful:511,skipped:2,pending:0}]){
  const calls=[];
  const t=make(async(p,m,k)=>{calls.push([p,m,k]);return reply(200,counts);});
  assert.equal((await t.submit("BORROW",id)).status,counts.status==="complete"?"complete":"unavailable");
  assert.deepEqual(calls,[["farm/v2/friends/borrow-all","GET",id]]);
 }
});
