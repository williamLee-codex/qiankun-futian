import test from "node:test";
import assert from "node:assert/strict";
import {makeExactParentPsqlOperatorSources} from "./operator-two-role-psql-adapter.mjs";
import {recoverProductionFriendPair} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const scope={actorId:id(1),parentId:id(5),kind:"ASSIST",dayStart:Date.parse("2026-12-23T05:00:00+08:00")};
const p={...scope,targetId:id(2),requestId:"farm-assist-all:"+scope.dayStart+":"+id(3),operationId:id(10),targetOperationId:id(11)};
const next={...scope,targetId:id(6),requestId:"farm-assist-all:"+scope.dayStart+":"+id(7),operationId:id(12),targetOperationId:id(13)};
const args=[p.actorId,p.targetId,p.parentId,p.requestId,p.kind,p.dayStart,p.operationId,p.targetOperationId];
const Q={fence:"select farm_v2_friend_batch_release.fence_for_exact_end($1) as disposition",end:"select public.farm_v2_end_friend_batch_release_child($1,$2,$3,$4,$5,$6,$7,$8) as ack",record:"select farm_v2_friend_batch_release.record_exact_end($1,$2,$3) as recorded"};
function fixture(recorded=true){
 const statements=[];let active=p;
 const sources=makeExactParentPsqlOperatorSources({scope,expiresAt:Date.now()+60000,audit:async()=>{},authorizeOperation:async op=>op===p.operationId?p:op===next.operationId?next:null,sites:{
  farm:{attest:async()=>true,runSql:async sql=>{statements.push(sql);if(sql.includes("fence_for_exact_end")){active=sql.includes(next.operationId)?next:p;return JSON.stringify({disposition:{...active,heldDigest:"a".repeat(64),outcome:"COMMITTED",receipt:{oneClick:true,successful:false,landIds:[]}}});}return JSON.stringify({recorded});}},
  core:{attest:async()=>true,runSql:async sql=>{statements.push(sql);return JSON.stringify({ack:{...active,settled:true}});}}
 }});
 return {sources,statements};
}
test("real-ABI psql adapter accepts a pair only after authoritative same-parent read and existing exact End",async()=>{
 const {sources,statements}=fixture();
 for(const pair of [p,next])assert.deepEqual(await recoverProductionFriendPair({operationId:pair.operationId,caseId:"fixture",operator:"fixture",evidence:"existing signed hold"},sources),{settled:true,outcome:"COMMITTED",receipt:{oneClick:true,successful:false,landIds:[]}});
 assert.equal(statements.length,6);
 assert.ok(statements.every(sql=>sql.startsWith("SELECT row_to_json(x) FROM (select ")));
});
test("rejects arbitrary SQL, unbound op and record before actual Core ACK",async()=>{
 const {sources,statements}=fixture();
 await assert.rejects(sources.farm.query("select 1",[]));
 await assert.rejects(sources.farm.query(Q.fence,[id(99)]));
 await assert.rejects(sources.farm.query(Q.record,[p.operationId,p.targetOperationId,"a".repeat(64)]));
 assert.equal(statements.length,0);
});
test("another child is refused even after Core End until Farm record is acknowledged",async()=>{
 const {sources,statements}=fixture(false);
 await sources.farm.query(Q.fence,[p.operationId]);await sources.core.query(Q.end,args);
 await assert.rejects(sources.farm.query(Q.fence,[next.operationId]));
 await assert.rejects(sources.farm.query(Q.record,[p.operationId,p.targetOperationId,"a".repeat(64)]));
 await assert.rejects(sources.farm.query(Q.fence,[next.operationId]));
 assert.equal(statements.length,3);
});
