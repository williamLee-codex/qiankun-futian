import assert from "node:assert/strict";
import test from "node:test";
import {recoverProductionFriendPair as recover} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const disposition={actorId:id(1),targetId:id(2),parentId:id(3),operationId:id(4),targetOperationId:id(5),
  kind:"ASSIST",dayStart:10800,requestId:"farm-assist-all:10800:"+id(6),heldDigest:"a".repeat(64),outcome:"NO_WRITE",receipt:null};
const operator={operationId:id(4),caseId:"fixture-1",operator:"operator-fixture",evidence:"private fixture evidence"};
test("Core is never called before a durable returned Farm fence",async()=>{
 const seq=[];
 const sources={verifyOperatorRuntime:async()=>true,audit:async ({phase,evidenceDigest})=>{
  assert.match(evidenceDigest,/^[0-9a-f]{64}$/); seq.push(phase);
 },farm:{query:async()=>{seq.push("farm"); throw Error("COMMIT lost");}},core:{query:async()=>{seq.push("core");}}};
 await assert.rejects(recover(operator,sources),/COMMIT lost/);
 assert.deepEqual(seq,["attempt","farm"]);
});
test("Core mismatch never records the End; exact retry reuses the same pair",async()=>{
 const seq=[]; let wrong=true;
 const sources={verifyOperatorRuntime:async()=>true,audit:async({phase})=>{seq.push(phase);},
 farm:{query:async(sql,args)=>{
  if(sql.includes("fence_for_exact_end")){assert.deepEqual(args,[id(4)]);seq.push("farm fence");return {rows:[{disposition}]};}
  assert.deepEqual(args,[id(4),id(5),"a".repeat(64)]);seq.push("farm record");return {rows:[{recorded:true}]};
 }},core:{query:async(_sql,args)=>{
  assert.deepEqual(args,[id(1),id(2),id(3),disposition.requestId,"ASSIST",10800,id(4),id(5)]);
  seq.push("core end");return {rows:[{ack:{...disposition,settled:true,targetOperationId:wrong?id(9):id(5)}}]};
 }}};
 await assert.rejects(recover(operator,sources),/AWAITING_BOTH_ENDS/);
 wrong=false;
 assert.deepEqual(await recover(operator,sources),{settled:true,outcome:"NO_WRITE",receipt:null});
 assert.deepEqual(seq,["attempt","farm fence","farm-fenced","core end","attempt","farm fence","farm-fenced","core end","farm record","complete"]);
});
