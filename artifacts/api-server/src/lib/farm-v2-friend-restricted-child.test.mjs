import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import assert from "node:assert/strict";
import {test} from "node:test";
const source=await readFile(new URL("./farm-v2-friend-player-batch-native.ts",import.meta.url),"utf8");
const bind=new Function("deps","const {isCandidateFriendDatabase,startOfFarmDay,friendBatchChildId,withFarmFriendAuthority,farmAuthorityContext,planRestrictedFriendAssets}=deps;"+
 stripTypeScriptTypes(source.replace(/^import .*;\r?$/gm,"").replace(/^export /gm,""))+
 ";return bindNativeCandidateFriendBatchChild");
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
for(const state of ["settled","pending","missing","fence-closed","writer-reread","writer-unconfirmed"]) test("restricted native receipt "+state,async()=>{
 const actorId=id(1),targetId=id(2),requestId=id(3),child=id(4),day=1;
 const database={pool:{query(){assert.fail("Restricted runtime must not query raw tables");}}};
 const calls=[];let confirmed=false;
 const writer=state.startsWith("writer-");
 const attach=bind({isCandidateFriendDatabase:v=>v===database,startOfFarmDay:x=>x,friendBatchChildId:()=>child});
 const svc=attach({database,actorId,requestId,kind:"ASSIST",launchToken:"fvs1."+"a".repeat(43),
  qaActors:new Set([actorId,targetId]),coreOrigin:"https://isolated.vercel.app",lease:{},
  checkPrivateScope:async()=>state!=="fence-closed",
  recordCommittedEnd:writer?async()=>true:undefined,
  settleHeldChild:async()=>{
   if(!writer)assert.fail("Cannot settle externally before a restricted acknowledgement writer exists");
   confirmed=state==="writer-reread";
   return true;
  },
  readCommittedChild:async (peer,expectedDay)=>{
   calls.push([peer,expectedDay]);return state==="missing"?null:{operationId:id(5),targetOperationId:id(6),coreSettled:state==="settled"||confirmed,receipt:{oneClick:true,successful:true,landIds:[1]}};
  }});
 const args={actorId,targetId,requestId:child,expectedFarmDayStart:day};
 if(state==="settled")assert.deepEqual(await svc.mutateHeldChild(args),{successful:true,landIds:[1]});
 if(state==="writer-reread")assert.deepEqual(await svc.readChildReceipt(args),{successful:true,landIds:[1]});
 if(state==="writer-unconfirmed")await assert.rejects(svc.readChildReceipt(args),/RECOVERY_REQUIRED/);
 if(state==="pending")await assert.rejects(svc.readChildReceipt(args),/RECOVERY_REQUIRED/);
 if(state==="missing"){
  assert.equal(await svc.readChildReceipt(args),null);
  await assert.rejects(svc.mutateHeldChild(args),/CANDIDATE_CLOSED/);
 }
 if(state==="fence-closed")await assert.rejects(svc.readChildReceipt(args),/CANDIDATE_CLOSED/);
 assert.deepEqual(calls,state==="fence-closed"?[]:state==="missing"||writer?[[targetId,day],[targetId,day]]:[[targetId,day]]);
});

test("only a complete restricted transaction composition mutates an unposted exact child",async()=>{
 const actorId=id(1),targetId=id(2),requestId=id(3),child=id(4),operationId=id(5),targetOperationId=id(6);
 const day=Date.now(),calls=[];
 const database={pool:{query(){assert.fail("Must not query raw tables");}}};
 const expected={actorId,targetId,kind:"ASSIST",parentId:requestId,requestId:"farm-assist-all:"+day+":"+child,
   dayStart:day,operationId,targetOperationId};
 const registerHeldChild=async()=>true;
 const plan={lands:[{id:1}],interaction:{}};
 const attach=bind({isCandidateFriendDatabase:v=>v===database,startOfFarmDay:()=>day,friendBatchChildId:()=>child,
  farmAuthorityContext:{getStore:()=>({userId:actorId,operationId,qualification:0,targetQualification:0,
   participants:[{userId:actorId,operationId},{userId:targetId,operationId:targetOperationId}]})},
  async withFarmFriendAuthority(op,run){
   assert.equal(op.candidate.registerHeldChild,registerHeldChild);calls.push("held");
   return run(Date.now()+2000);
  },
  planRestrictedFriendAssets({claim,roster}){assert.deepEqual(claim,expected);assert.equal(roster.ownerId,actorId);calls.push("derived");return plan;}
 });
 const svc=attach({database,actorId,requestId,kind:"ASSIST",launchToken:"fvs1."+"a".repeat(43),
  qaActors:new Set([actorId,targetId]),coreOrigin:"https://isolated.vercel.app",lease:{},
  checkPrivateScope:async()=>true,recordCommittedEnd:async()=>true,settleHeldChild:async()=>true,
  readCommittedChild:async()=>null,registerHeldChild,
  async runAssetTransaction(claim,compute){assert.deepEqual(claim,expected);assert.equal(await compute({}),plan);
    calls.push("committed");return {oneClick:true,successful:true,landIds:[1]};}
 });
 assert.deepEqual(await svc.mutateHeldChild({actorId,targetId,requestId:child,expectedFarmDayStart:day},async()=>({ownerId:actorId})),
    {successful:true,landIds:[1]});
 assert.deepEqual(calls,["held","derived","committed"]);
});
