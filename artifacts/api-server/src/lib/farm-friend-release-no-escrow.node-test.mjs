import assert from "node:assert/strict";
import test from "node:test";
import {recoverProductionFriendPair} from "./farm-friend-release-exact-end.mjs";
const operationId="11111111-1111-4111-8111-111111111111";
const input={operationId,caseId:"missing-core-begin",operator:"test-only-attested-operator",evidence:"Farm pair registered, no Core signed escrow"};
test("registered pair without signed Core Begin escrow cannot be fenced or declared settled",async()=>{
 const farmCalls=[],coreCalls=[],audit=[];
 const sources={
   verifyOperatorRuntime:async()=>true,
   audit:async row=>audit.push(row),
   farm:{query:async(sql,args)=>{
     farmCalls.push([sql,args]);
     return {rows:[{disposition:null}]};
   }},
   core:{query:async(sql,args)=>{
     coreCalls.push([sql,args]);
     return {rows:[{escrow:null}]};
   }},
   lostBegin:{publicKey:null,pins:{}}
 };
 await assert.rejects(recoverProductionFriendPair(input,sources),/RECOVERY_EVIDENCE_REQUIRED/);
 assert.equal(farmCalls.length,1);assert.match(farmCalls[0][0],/fence_for_exact_end/);
 assert.equal(coreCalls.length,1);assert.match(coreCalls[0][0],/read_exact_friend_batch_begin_recovery/);
 assert.equal(audit.length,1);
 assert.deepEqual(audit.map(row=>row.phase),["attempt"]);
});
test("the release recovery ABI cannot be called by the un-attested player-facing runtime",async()=>{
 let calls=0;
 await assert.rejects(recoverProductionFriendPair(input,{
   verifyOperatorRuntime:async()=>false,audit:async()=>{calls++;},
   farm:{query:async()=>{calls++;}},core:{query:async()=>{calls++;}}
 }),/RECOVERY_EVIDENCE_REQUIRED/);
 assert.equal(calls,0);
});
