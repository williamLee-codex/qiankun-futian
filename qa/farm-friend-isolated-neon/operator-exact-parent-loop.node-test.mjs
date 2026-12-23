import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {runExactQaParentOperatorLoop} from "./operator-exact-parent-loop.mjs";
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actorId=id(1),parentId=id(90),kind="ASSIST",dayStart=Date.parse("2026-12-23T05:00:00+08:00");
const now=dayStart+100000;
const input={actorId,parentId,kind,dayStart,expiresAt:now+1800000,operator:"fixture-only",evidence:"fixture same-parent receipt loop"};
const derive=(actor,parent,target,k)=>{const h=createHash("sha256").update(JSON.stringify(["farm.v2."+k.toLowerCase()+".all.v1",actor,parent,target])).digest("hex");return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");};
const targets=Array.from({length:50},(_,i)=>({targetId:id(i+2),requestId:derive(actorId,parentId,id(i+2),kind)}));
const plan={actorId,requestId:parentId,kind,dayStart,targets};
function fixture(mode="ok"){
 const pairs=new Map(),committed=new Map(),events=[];let receipt=null;
 const record=(pair)=>committed.get(pair.operationId);
 const ports={
   now:()=>now,verifyScope:async s=>s.actorId===actorId&&s.parentId===parentId,
   deriveChildId:derive,readParent:async()=>({plan,receipt}),
   readPair:async expected=>pairs.get(expected.targetId)??null,
   readSettledChild:async pair=>record(pair)?.settled?{operationId:pair.operationId,targetOperationId:pair.targetOperationId,coreSettled:true,receipt:record(pair).receipt}:null,
   resumeParent:async scope=>{
     assert.equal(scope.parentId,parentId);assert.equal(scope.actorId,actorId);
     const i=pairs.size;
     if(i===targets.length){assert.equal([...committed.values()].filter(x=>x.settled).length,50);receipt={status:"complete",successful:49,skipped:1,pending:0};events.push("seal");return;}
     if(i>0)assert.equal(record(pairs.get(targets[i-1].targetId)).settled,true);
     const t=targets[i];
     const p={...scope,targetId:t.targetId,requestId:"farm-assist-all:"+dayStart+":"+t.requestId,operationId:id(200+i*2),targetOperationId:id(201+i*2)};
     pairs.set(t.targetId,p);committed.set(p.operationId,{receipt:{oneClick:true,successful:i!==0,landIds:i===0?[]:[2]},settled:false});
     events.push("begin:"+i);
   },
   sources:{verifyOperatorRuntime:async()=>true,audit:async()=>{},
     farm:{query:async(sql,args)=>{
       const p=[...pairs.values()].find(p=>p.operationId===args[0]);
       if(sql.includes("fence_for_exact_end")){
         if(mode==="no-escrow")return {rows:[{disposition:null}]};
         return {rows:[{disposition:{...p,...(mode==="wrong-pair"?{targetId:id(99)}:{}),heldDigest:"a".repeat(64),outcome:"COMMITTED",receipt:record(p).receipt}}]};
       }
       assert.match(sql,/record_exact_end/);record(p).settled=true;events.push("record:"+[...pairs.values()].indexOf(p));return {rows:[{recorded:true}]};
     }},
     core:{query:async(sql,args)=>{
       if(sql.includes("read_exact_friend_batch_begin_recovery"))return {rows:[{escrow:null}]};
       assert.match(sql,/end_friend_batch_release_child/);
       if(mode==="lost-end")throw Error("lost response");
       const p=[...pairs.values()].find(p=>p.operationId===args[6]);events.push("end:"+[...pairs.values()].indexOf(p));
       return {rows:[{ack:{...p,settled:true}}]};
     }},
     lostBegin:{pins:{},publicKey:null}
   }
 };
 return {ports,events,pairs};
}
test("50-child local operator loop uses one persisted parent and requires exact paired End/read before next child",async()=>{
 const f=fixture();const result=await runExactQaParentOperatorLoop(input,f.ports);
 assert.deepEqual(result,{status:"complete",actorId,parentId,kind,successful:49,skipped:1,pending:0});
 assert.equal(f.events.length,151);
 for(let i=0;i<50;i++)assert.deepEqual(f.events.slice(i*3,i*3+3),["begin:"+i,"end:"+i,"record:"+i]);
 assert.equal(f.events[150],"seal");
});
for(const mode of ["no-escrow","wrong-pair","lost-end"]){
 test("stops before second child on "+mode,async()=>{
   const f=fixture(mode);const result=await runExactQaParentOperatorLoop(input,f.ports);
   assert.equal(result.status,"pending");assert.equal(result.successful,0);assert.equal(result.skipped,0);assert.equal(result.pending,50);
   assert.equal(f.pairs.size,1);assert.deepEqual(f.events,["begin:0"]);
 });
}
test("expired scope starts no child",async()=>{
 const f=fixture();assert.equal((await runExactQaParentOperatorLoop({...input,expiresAt:now},f.ports)).status,"pending");
 assert.equal(f.pairs.size,0);
});
test("existing registered no-escrow child does not issue another parent resume",async()=>{
 const f=fixture("no-escrow");
 await f.ports.resumeParent({actorId,parentId,kind,dayStart});
 const result=await runExactQaParentOperatorLoop(input,f.ports);
 assert.equal(result.status,"pending");assert.equal(result.pending,50);
 assert.equal(f.pairs.size,1);assert.deepEqual(f.events,["begin:0"]);
});
