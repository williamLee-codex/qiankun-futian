import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const source=stripTypeScriptTypes((await readFile(new URL("./farm-v2-friend-paired-recovery.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,"")).replace("export function","function");
const op="11111111-1111-4111-8111-000000000001",id="11111111-1111-4111-8111-000000000002";
for(const mode of ["default-off","invalid-named","wrong-operation","valid-candidate","release-conflict","legacy-release"])test(mode,async()=>{
 let connects=0,auth=0,cap=0;
 const scope="farm.friend.batch.recover",request=new Request("https://fixture.invalid",{method:"POST"});
 process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1=["release-conflict","legacy-release"].includes(mode)?"1":"0";
 const fn=new Function("farmAuthorityPool",source+";return makeFarmFriendPairedRecovery")({async connect(){connects++;throw Error("STOP_AFTER_EXPECTED_CONNECT")}});
 const run=fn({
   async authenticate(){auth++;return {id,appId:"qiankun-futian",scope:mode==="invalid-named"?"player":scope}},
   core:async()=>{throw Error("NO CORE CALL EXPECTED");},
   ...(!["default-off","legacy-release"].includes(mode)?{authorizeCandidateInvocation(q,operation,caller){
      cap++;assert.equal(q,request);assert.equal(operation,op);assert.deepEqual(caller,{id,appId:"qiankun-futian",scope});
      return mode==="valid-candidate";
   }}:{}),
 });
 const allowed=mode==="valid-candidate"||mode==="legacy-release";
 await assert.rejects(run(request,{operationId:op,evidence:"disposable gate"}),allowed?/STOP_AFTER_EXPECTED_CONNECT/:/EVIDENCE_REQUIRED/);
 assert.equal(connects,allowed?1:0);
 assert.equal(auth,["default-off","release-conflict"].includes(mode)?0:1);
 assert.equal(cap,["valid-candidate","wrong-operation"].includes(mode)?1:0);
});
