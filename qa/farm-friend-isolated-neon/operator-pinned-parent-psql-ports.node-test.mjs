import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {makePinnedParentOperatorPorts} from "./operator-pinned-parent-psql-ports.mjs";
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const marker=id(100),scope={actorId:id(1),parentId:id(90),kind:"ASSIST",dayStart:Date.parse("2026-12-23T05:00:00+08:00")};
const derive=(a,p,t,k)=>{const h=createHash("sha256").update(JSON.stringify(["farm.v2."+k.toLowerCase()+".all.v1",a,p,t])).digest("hex");return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");};
const targets=Array.from({length:50},(_,i)=>({targetId:id(i+2),requestId:derive(scope.actorId,scope.parentId,id(i+2),scope.kind)}));
const plan={actorId:scope.actorId,requestId:scope.parentId,kind:scope.kind,dayStart:scope.dayStart,targets};
const expected={...scope,targetId:targets[0].targetId,requestId:"farm-assist-all:"+scope.dayStart+":"+targets[0].requestId};
const pair={...expected,operationId:id(200),targetOperationId:id(201)};
function fixture(){
 let state="NOT_REGISTERED";const sqls=[],resumes=[];
 const options={scope,marker,expiresAt:Date.now()+60000,deriveChildId:derive,audit:async()=>{},resumeParent:async s=>resumes.push(s),
  sites:{farm:{attest:async()=>true,runSql:async sql=>{
   sqls.push(sql);
   assert.ok(sql.includes(marker)&&sql.includes(scope.actorId)&&sql.includes(scope.parentId));
   if(sql.includes(",NULL)"))return JSON.stringify({out:{plan,receipt:null,progress:{successful:0,skipped:0}}});
   if(state==="DENIED")return JSON.stringify({out:null});
   if(state==="NOT_REGISTERED")return JSON.stringify({out:{status:state,index:0}});
   return JSON.stringify({out:{...pair,index:0,status:state,held:state==="COMMITTED",coreSettled:state!=="REGISTERED",receipt:state==="COMMITTED"?{oneClick:true,successful:false,landIds:[]}:null}});
  }},core:{attest:async()=>true,runSql:async()=>{throw Error("must not call");}}}
 };
 return {ports:makePinnedParentOperatorPorts(options),set:v=>state=v,sqls,resumes};
}
test("read ports reuse exact parent and ordered child via only scoped operator SQL; player resume is separate",async()=>{
 const f=fixture();assert.deepEqual((await f.ports.readParent(scope)).plan,plan);
 assert.equal(await f.ports.readPair(expected),null);
 await f.ports.resumeParent(scope);assert.equal(f.resumes.length,1);assert.deepEqual(f.resumes[0],scope);
 f.set("REGISTERED");assert.deepEqual(await f.ports.readPair(expected),pair);
 assert.equal(await f.ports.readSettledChild(pair),null);
 f.set("FENCED_NO_WRITE");assert.equal(await f.ports.readSettledChild(pair),null);
 f.set("COMMITTED");assert.deepEqual(await f.ports.readSettledChild(pair),{operationId:pair.operationId,targetOperationId:pair.targetOperationId,coreSettled:true,receipt:{oneClick:true,successful:false,landIds:[]}});
});
test("wrong actor/parent blocked before SQL; NULL read is not a missing child",async()=>{
 const f=fixture();
 await assert.rejects(f.ports.readParent({...scope,actorId:id(99)}));await assert.rejects(f.ports.resumeParent({...scope,parentId:id(99)}));assert.equal(f.sqls.length,0);assert.equal(f.resumes.length,0);
 await f.ports.readParent(scope);f.set("DENIED");await assert.rejects(f.ports.readPair(expected));
});
