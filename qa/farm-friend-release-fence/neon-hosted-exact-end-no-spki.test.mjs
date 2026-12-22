import assert from "node:assert/strict";
import {createHash,createPublicKey} from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
const runner=fs.readFileSync(new URL("./neon-hosted-exact-end.mjs",import.meta.url),"utf8");
const start=runner.indexOf("const host="),end=runner.indexOf("const pools={};");
let observed=null;
const {plan,verifyEntry,recoverScoped,day}=vm.runInNewContext(runner.slice(start,end)+";({plan,verifyEntry,recoverScoped,day})",{
 Buffer,createHash,createPublicKey,console:{log(){}},Date,URL,
 async recoverProductionFriendPair(_request,sources){observed=sources;return {settled:true,outcome:"COMMITTED"};}
});
const a="14e56410-4e44-4330-955d-cdc4aacff01e";
// These invented IDs are local test inputs only, never a hosted QA manifest.
const fake=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const scope={purpose:"hosted-friend-qa-exact-end",marker:"b0ea5fb5-8350-47f8-bb40-70eefc9ed540",
 approvalRef:"local-assertion",operator:"local-assertion",caseId:"local-assertion",actorId:a,
 approvedTargets:Array.from({length:50},(_,i)=>fake(i+1)),
 pins:{keyId:"040ca7584e49adaed858e73d853731847d38ac2a92a4d3b3bf485b9582a8bcaf",
  coreDeployment:"dpl_B3xFcAiv1anD5rLNiRbrxaZPTxch",farmDeployment:"dpl_5HehXnk6GSbMdhNk1UYMvgk5KBbY",
  coreSource:"a582c801f33406defe37f70c42775e094e49cd71",farmSource:"781b761d52fd6f616feef1eeb2972d732862dee5"}};
const key=plan(scope);
assert.equal(key,null);
assert.throws(()=>plan({...scope,pins:{...scope.pins,keyId:"a".repeat(64)}}),/FARM_HOSTED_QA_REFUSED/);
assert.throws(()=>plan({...scope,publicKeySpkiBase64:"invalid"}),/FARM_HOSTED_QA_REFUSED/);
const target=scope.approvedTargets[0],parent=fake(100),d=day(Date.now());
const hex=createHash("sha256").update(JSON.stringify(["farm.v2.assist.all.v1",a,parent,target])).digest("hex");
const child=[hex.slice(0,8),hex.slice(8,12),"4"+hex.slice(13,16),"8"+hex.slice(17,20),hex.slice(20,32)].join("-");
const entry={actorId:a,targetId:target,parentId:parent,dayStart:d,kind:"ASSIST",requestId:"farm-assist-all:"+d+":"+child,
 operationId:fake(101),targetOperationId:fake(102),expected:"COMMITTED",evidenceRef:"local-only"};
assert.doesNotThrow(()=>verifyEntry(entry,scope,key));
assert.doesNotThrow(()=>verifyEntry({...entry,expected:"NO_WRITE"},scope,key));
let opened=0;
await assert.rejects(recoverScoped(scope,{...entry,expected:"LOST_BEGIN_NO_WRITE"},key,{},async()=>{opened++;return true;}),/FARM_HOSTED_QA_REFUSED/);
assert.equal(opened,0);
assert.equal(observed,null);
await recoverScoped(scope,entry,key,{},async()=>true);
assert.equal(Object.hasOwn(observed,"lostBegin"),false);
console.log("HOSTED_QA_NO_SPKI_NATIVE_DIFF_PASS");
