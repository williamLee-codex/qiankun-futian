import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import assert from "node:assert/strict";
import {test} from "node:test";
const src=stripTypeScriptTypes((await readFile(new URL("./farm-v2-friend-player-batch-native.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,""));
const load=new Function("d","const {isCandidateFriendDatabase,startOfFarmDay,friendBatchChildId,withFarmFriendAuthority,mutateFarmV2FriendBatchCandidate,makeFriendBatchPlayerService}=d;"+src.replace(/^export /gm,"")+";return bindNativeCandidateFriendBatchChild");
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
for(const mode of ["ack","unconfirmed","settled","receipt-absent","wrong-pair"]) test("candidate durable receipt: "+mode,async()=>{
 const ev=[], actorId=id(1),targetId=id(2), requestId=id(3), child=id(4),operationId=id(5),targetOperationId=id(6),dayStart=1;
 const launchToken="fvs1."+"a".repeat(43),full="farm-assist-all:"+dayStart+":"+child;
 const settled=mode==="settled";
 const receipt=mode==="receipt-absent"?[]:[{action:`FRIEND:ASSIST:${targetId}:AUTO`,response:{oneClick:true,successful:true,landIds:[1]},transaction_state:"COMPLETED"}];
 const pool={query:async(q,p)=>{
   if(q.startsWith("SELECT action,response")){assert.deepEqual(p,[actorId,full]);return {rows:receipt};}
   assert.deepEqual(p.slice(0,6),[actorId,targetId,requestId,full,"ASSIST",dayStart]);
   if(q.includes("UPDATE")){ev.push("ack-stored");assert.deepEqual(p.slice(6),[operationId,targetOperationId]);return {rowCount:2};}
   ev.push("recover-pair");
   return {rows:[{operationId:mode==="wrong-pair"?targetId:operationId,targetOperationId:mode==="wrong-pair"?targetId:targetOperationId,coreSettled:settled}]};
  }};
 const database={pool};
 const bind=load({
  isCandidateFriendDatabase:v=>v===database,
  startOfFarmDay:x=>x,friendBatchChildId:()=>child,
  withFarmFriendAuthority:async()=>{throw new Error("unexpected second attempt")},
 });
 const service=bind({database,actorId,launchToken,requestId,kind:"ASSIST",coreOrigin:"https://isolated.vercel.app",qaActors:new Set([actorId,targetId]),lease:{},checkPrivateScope:async()=>true, verifyHeldGrant:async()=>null,
  settleHeldChild:async p=>{ev.push("paired-end");assert.deepEqual(p,{actorId,targetId,parentId:requestId,requestId:full,kind:"ASSIST",dayStart,operationId,targetOperationId,launchToken});return mode==="ack";}
 });
 const call=service.readChildReceipt({actorId,targetId,requestId:child,expectedFarmDayStart:dayStart});
 if(mode==="ack"||mode==="settled")assert.deepEqual(await call,{successful:true,landIds:[1]});
 else if(mode==="receipt-absent")assert.equal(await call,null);
 else await assert.rejects(call,/RECOVERY_REQUIRED/);
 assert.deepEqual(ev,{
  ack:["recover-pair","paired-end","ack-stored"],unconfirmed:["recover-pair","paired-end"],settled:["recover-pair"],"receipt-absent":[],"wrong-pair":["recover-pair"]
 }[mode]);
});
test("candidate binder refuses missing and unissued pool bindings",()=>{
 const bind=load({isCandidateFriendDatabase:()=>false});
 assert.throws(()=>bind({}),/CANDIDATE_CLOSED/);
 assert.throws(()=>bind({database:{pool:{query(){throw Error("must not query")}}}}),/CANDIDATE_CLOSED/);
});
