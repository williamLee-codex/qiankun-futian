const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ts=require(process.env.CORE_PROOF_TS);
const runFile="artifacts/api-server/src/lib/farm-friend-release-runtime.ts";
for(const file of [runFile,"artifacts/api-server/src/lib/farm-v2-friend-actions.ts","lib/db/src/index.ts"]){
 const r=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.deepEqual(r.diagnostics,[]);
}
const compiled=ts.transpileModule(fs.readFileSync(runFile,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const env={};const exp={};const touched=[];
const db=role=>({options:{connectionString:"postgresql://farm_v2_runtime:placeholder@"+(role.endsWith("core_operator")?"core":"farm")+".example.test/farm"},query:async(s)=>{
 touched.push(role+":"+s.slice(0,14));
 if(s.includes("current_database()"))return {rows:[{db:role.endsWith("core_operator")?"core":"farm",role,privileged:false}]};
 if(s.includes(".journal("))return {rows:[{row:{plan:{targets:[{}]},receipt:null,progress:{successful:0,skipped:0}}}]};
 throw Error("unexpected query");
}});
const modules={
 "node:crypto":require("node:crypto"),"@workspace/db":{pool:db("farm_v2_runtime"),createScopedFarmFriendReleaseConnection:(_d,role)=>db(role)},
 "./farm-v2-platform":{farmV2PlatformConnection:()=>({base:new URL("https://core.example.test"),secret:"unused",sessionSecret:"fixture",sessionSecretHeader:"x-farm-v2-shared-secret"}),farmV2OperationBridgeHeaders:()=>({"x-farm-v2-shared-secret":"fixture"})},
 "./farm-v2-platform-fetch":{farmV2PlatformFetch:async url=>{touched.push(url.pathname);return {ok:true,json:async()=>({appId:"qiankun-futian",userId:"a"})};}},
};
vm.runInNewContext(compiled,{require:x=>modules[x]??{},exports:exp,process:{env},URL,AbortSignal,Buffer,console});
const input={actorId:"a",launchToken:"fvs1.placeholder",requestId:"b",kind:"BORROW",mode:"receipt"};
(async ()=>{
 assert.equal((await exp.runFarmV2FriendBatchRelease(input)).status,404);
 Object.assign(env,{FARM_V2_FRIEND_BATCH_RELEASE_ENABLED:"1",VERCEL_PROJECT_ID:"prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL",VERCEL_ENV:"preview"});
 assert.equal((await exp.runFarmV2FriendBatchRelease(input)).status,404);
 assert.deepEqual(touched,[]);
 env.VERCEL_ENV="production";
 assert.equal((await exp.runFarmV2FriendBatchRelease(input)).status,404);
 assert.deepEqual(touched,[]);
 const current="dpl_"+"a".repeat(22);
 Object.assign(env,{FARM_V2_FRIEND_RELEASE_KEY_ID:"kid",FARM_V2_FRIEND_RELEASE_CORE_HOST:"core.example.test",
  FARM_V2_FRIEND_RELEASE_CORE_SOURCE:"a".repeat(40),FARM_V2_FRIEND_RELEASE_CORE_DEPLOYMENT:"dpl_"+"b".repeat(22),
  VERCEL_GIT_COMMIT_SHA:"b".repeat(40),VERCEL_DEPLOYMENT_ID:current,FARM_V2_FRIEND_RELEASE_ATTESTED_DEPLOYMENT:current,
  FARM_V2_FRIEND_RELEASE_PUBLIC_SPKI_B64:"fixture",FARM_V2_FRIEND_RELEASE_FARM_DB_HOST:"farm.example.test",
  FARM_V2_FRIEND_RELEASE_CORE_DB_HOST:"core.example.test",FARM_V2_FRIEND_RELEASE_CORE_DB:"core",FARM_V2_FRIEND_RELEASE_FARM_DB:"farm",
  FARM_V2_FRIEND_RELEASE_VERIFIER_DSN:"postgresql://farm_v2_friend_release_verifier:x@farm.example.test/farm",
  FARM_V2_FRIEND_RELEASE_FARM_OPERATOR_DSN:"postgresql://farm_v2_friend_release_farm_operator:x@farm.example.test/farm",
  FARM_V2_FRIEND_RELEASE_CORE_OPERATOR_DSN:"postgresql://farm_v2_friend_release_core_operator:x@core.example.test/core"});
 assert.equal((await exp.runFarmV2FriendBatchRelease({...input,actorId:"wrong"})).status,404);
 assert.equal(touched.filter(x=>x.includes(".journal(")).length,0);
 assert.equal((await exp.runFarmV2FriendBatchRelease(input)).body.status,"pending");
 assert.equal(touched.filter(x=>x.includes(":select farm_v2")).length,1);
 console.log("FARM_RUNTIME_COMPOSER_PASS: no I/O when disabled/preview/unpinned, existing session rejects wrong actor, role-checked receipt read only");
})().catch(e=>{console.error(e);process.exitCode=1});
