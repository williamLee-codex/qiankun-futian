import {test} from "node:test";
import assert from "node:assert/strict";
import {makeFriendBatchPlayerService} from "./farm-v2-friend-player-batch";
const id=(n:number)=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actors=Array.from({length:53},(_,i)=>id(i+2));
const actorId=id(1),requestId=id(700),auth="Bearer fvs1."+"a".repeat(43);
const now=Date.parse("2026-12-17T22:00:00Z");
for(const [label,expected] of [["closed",404],["peer-stale",404],["assist-29",409],["assist-30",200],
 ["borrow-49",409],["borrow-50",200],["foreign-roster",503],["receipt-empty",404],["resume-empty",404],["lost-result",200],["wrong-kind",409]] as const) test(label,async()=>{
 const kind=label.startsWith("borrow")?"BORROW":"ASSIST";
 let count=label==="assist-29"?29:label==="borrow-49"?49:kind==="ASSIST"?30:50;
 const map=new Map(), child=new Map();
 let debit=0,touched=0,needsAck=label==="lost-result";
 const endpoint=makeFriendBatchPlayerService({
  enabled:()=>label!=="closed",now:()=>now,
  async open(_req,request){
   return {actorId,appId:"qiankun-futian",requestId:request.requestId,kind:request.kind,
    signedCoreProofExpires:label==="peer-stale"?now:now+60000,sessionExpires:now+60000,profile:"fixed664-qa",
    qaActors:[actorId,...actors],checkPrivateScope:async()=>true,
    roster:{authenticate:async()=>({userId:actorId,appId:"qiankun-futian"}),
       readRoster:async()=>{touched++;return {friends:(label==="foreign-roster"?[id(400),...actors.slice(0,count-1)]:actors.slice(0,count)).map(id=>({id}))}},
       readTarget:async()=>({allowed:true,targetPaidCrystals:0})},
    journal:{
     read:async(_,k)=>map.get(k)??null,
     async putPlan(plan){const x=map.get(plan.requestId)??{plan,receipt:null,progress:{successful:0,skipped:0}};map.set(plan.requestId,x);return x},
     async checkpoint(_,k,p){map.get(k).progress=p},
     async seal(_,k,r){map.get(k).receipt=r;return r},
    },
    withBatchLock:async(_k,fn)=>fn(),
    readChildReceipt:async a=>child.get(a.requestId)??null,
    async mutateHeldChild(a){
      const old=child.get(a.requestId);if(old)return old;
      const receipt={successful:true,landIds:[2]};debit++;child.set(a.requestId,receipt);
      if(needsAck){needsAck=false;throw Error("fixture ack lost after commit")}
      return receipt;
    }
   };
  }
 });
 const invoke=(mode:"start"|"resume"|"receipt", k:"ASSIST"|"BORROW"=kind)=>endpoint(
  new Request("https://fixture.invalid",{method:mode==="receipt"?"GET":"POST",headers:{authorization:auth}}),{mode,requestId,kind:k});
 if(label==="wrong-kind"){assert.equal((await invoke("start")).status,200);assert.equal((await invoke("resume","BORROW")).status,409);return}
 const initial=await invoke(label==="resume-empty"?"resume":label==="receipt-empty"?"receipt":"start");
 assert.equal(initial.status,expected);
 if(label==="lost-result"){
  const uncertain=await initial.json();assert.ok(uncertain&&typeof uncertain==="object"&&"status" in uncertain);assert.equal(uncertain.status,"pending");assert.equal(debit,1);
  assert.equal((await invoke("resume")).status,200);
 }
 if(expected!==200){assert.equal(debit,0);assert.equal(map.size,0);if(["resume-empty","receipt-empty","peer-stale"].includes(label))assert.equal(touched,0);return}
 const used=touched, done=await invoke("receipt");
 const saved=await done.json();
 assert.deepEqual(saved,{status:"complete",successful:count,skipped:0,pending:0});
 assert.equal(debit,count);
 count=0;
 assert.deepEqual(await (await invoke("start")).json(),saved);
 assert.equal(touched,used);
 assert.equal(debit,saved.successful);
});
