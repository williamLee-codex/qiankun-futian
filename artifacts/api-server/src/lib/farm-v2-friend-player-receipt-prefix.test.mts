import {test} from "node:test";
import assert from "node:assert/strict";
import {makeFriendBatchPlayerService} from "./farm-v2-friend-player-batch";
import {makeBorrowAllPlan} from "./farm-v2-borrow-all";
const id=(n:number)=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actorId=id(1),requestId=id(700),auth="Bearer fvs1."+"a".repeat(43);
const now=Date.parse("2026-12-22T22:00:00Z");
const targets=Array.from({length:30},(_,i)=>id(i+2));
const raw={allowed:true,ownerId:actorId,friends:targets.map(id=>({id,farmerEligible:false}))};
test("settled prefix GET never mutates and explicit resume seals exact receipts without roster requalification",async()=>{
 const plan=makeBorrowAllPlan({actorId,requestId,kind:"ASSIST",now,verifiedRoster:raw});
 let entry:any={plan,receipt:null,progress:{successful:0,skipped:0}};
 const one={successful:true,landIds:[2]},zero={successful:false,landIds:[]};
 const settled=new Map([[plan.targets[0].requestId,one],[plan.targets[2].requestId,zero]]);
 let read=0,end=0,write=0,mutate=0,roster=0;
 const service=makeFriendBatchPlayerService({
  enabled:()=>true,now:()=>now,
  async open(_req,request){return {actorId,appId:"qiankun-futian",requestId:request.requestId,kind:request.kind,
   signedCoreProofExpires:now+60000,sessionExpires:now+60000,profile:"fixed664-qa",
   qaActors:[actorId,...targets],checkPrivateScope:async()=>true,
   roster:{authenticate:async()=>{roster++;throw Error("qualification changed")},readRoster:async()=>{roster++;throw Error("must not read")},readTarget:async()=>{roster++;throw Error("must not read")}},
   journal:{read:async()=>entry,putPlan:async()=>{throw Error("existing only")},checkpoint:async(_,__,p)=>{write++;entry.progress=p},
    seal:async(_,__,receipt)=>{write++;entry.receipt=receipt;return receipt}},
   withBatchLock:async(_key,fn)=>fn(),
   peekSettledChildReceipt:async a=>{read++;return settled.get(a.requestId)??null;},
   readChildReceipt:async a=>{end++;return settled.get(a.requestId)??null;},
   mutateHeldChild:async()=>{mutate++;throw Error("no new economic action")}
  }}
 });
 const invoke=(mode:"receipt"|"resume")=>service(new Request("https://fixture.invalid",{method:mode==="receipt"?"GET":"POST",headers:{authorization:auth}}),{mode,requestId,kind:"ASSIST"});
 const first=await invoke("receipt");assert.equal(first.status,200);
 assert.deepEqual(await first.json(),{status:"pending",successful:1,skipped:0,pending:29});
 assert.equal(read,2);assert.equal(end,0);assert.equal(write,0);assert.equal(mutate,0);assert.equal(roster,0);
 assert.deepEqual(entry.progress,{successful:0,skipped:0});
 for(const t of plan.targets.slice(1))settled.set(t.requestId,zero);
 const all=await invoke("receipt");assert.equal(all.status,200);
 assert.deepEqual(await all.json(),{status:"pending",successful:1,skipped:29,pending:0});
 assert.equal(write,0);assert.equal(end,0);assert.equal(mutate,0);
 const resume=await invoke("resume");assert.equal(resume.status,200);
 assert.deepEqual(await resume.json(),{status:"complete",successful:1,skipped:29,pending:0});
 assert.equal(end,30);assert.equal(write,31);assert.equal(mutate,0);assert.equal(roster,0);
 assert.equal(entry.receipt.status,"complete");
});