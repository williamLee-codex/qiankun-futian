import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const source=stripTypeScriptTypes((await readFile(new URL("./farm-v2-friend-paired-recovery.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,"")).replace("export function","function");
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
for(const mode of ["off","unauthorized","lostBegin","lostCommit","lostEnd","receipt","damaged"]) test(mode,async()=>{
 process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1=mode==="off"?"0":"1";
 const actor_id=id(1),target_id=id(2),parent_id=id(3),operation_id=id(4),target_operation_id=id(5),child=id(6);
 const request_id="farm-assist-all:1:"+child;
 const ref={actor_id,target_id,parent_id,operation_id,target_operation_id,request_id,day_start:"1",kind:"ASSIST"};
 const attempts=[actor_id,target_id].map((user_id,i)=>({user_id,id:i===0?operation_id:target_operation_id,request_id,action:"FRIEND:ASSIST",state:"OPEN",core_settled_at:null}));
 let both=false,calls=0,connects=0,firstFailure=mode==="lostEnd";
 const fakeClient={release(){},async query(q){
   if(q.includes("FROM public.farm_v2_friend_batch_pair_v1"))return {rows:[ref]};
   if(q.includes("FOR UPDATE"))return {rows:attempts};
   if(q.startsWith("UPDATE"))attempts.forEach(row=>{if(!row.core_settled_at)row.state="FENCED"});
   if(q.includes("FROM public.farm_v2_mutation"))return {rows:["receipt","damaged"].includes(mode)?[{action:`FRIEND:ASSIST:${target_id}:AUTO`,transaction_state:"COMPLETED",response:{oneClick:true,successful:true,landIds:[mode==="damaged"?6:1]}}]:[]};
   if(q==="COMMIT"){if(mode==="lostCommit")throw Error("lost local COMMIT");both=attempts.every(r=>r.state==="FENCED")}
   return {rows:[]};
 }};
 const fn=new Function("d","const {farmAuthorityPool,farmAuthorityLockKey,friendBatchChildId,fenceFarmAuthorization}=d;"+source+";return makeFarmFriendPairedRecovery")({
   farmAuthorityPool:{async connect(){connects++;return fakeClient},async query(q,args){return {rows:q.includes("count(*)")?[{n:attempts.filter(r=>r.core_settled_at).length}]:attempts.filter(r=>r.id===args[0])}}},
   farmAuthorityLockKey:x=>x,friendBatchChildId:()=>child,
   async fenceFarmAuthorization(p,rpc){await rpc("farm_v2_end_paid_operation",{p_user_id:p.userId,p_operation_id:p.operationId});attempts.find(r=>r.id===p.operationId).core_settled_at=true;}
 });
 const run=fn({
   authenticate:async()=>({id:"operator",appId:"qiankun-futian",scope:mode==="unauthorized"?"wrong":"farm.friend.batch.recover"}),
   async core(_name,args){assert.ok(both);calls++;assert.ok([operation_id,target_operation_id].includes(args.p_operation_id));
     if(firstFailure){firstFailure=false;throw Error("lost ACK after Core commit")}
   }
 });
 const request=new Request("https://example.com",{method:"POST"}),input={operationId:operation_id,evidence:"synthetic operator case"};
 if(mode==="lostBegin"||mode==="receipt")assert.deepEqual(await run(request,input),{state:"settled",outcome:mode==="receipt"?"replay":"no-write"});
 else if(mode==="lostEnd"){await assert.rejects(run(request,input),/lost ACK/);assert.equal((await run(request,input)).state,"settled")}
 else await assert.rejects(run(request,input));
 assert.equal(calls,mode==="lostEnd"?3:["lostBegin","receipt"].includes(mode)?2:0);
 if(["off","unauthorized"].includes(mode))assert.equal(connects,0);
});
