import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import test from "node:test";
import {recoverProductionFriendPair as recover} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const day=Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const scope={actorId:id(1),targetId:id(2),parentId:id(3),operationId:id(4),targetOperationId:id(5),
 kind:"ASSIST",dayStart:day,requestId:"farm-assist-all:"+day+":"+id(6)};
const auth={operationId:id(4),caseId:"fixture",operator:"private-fixture",evidence:"ticket-fixture"};
const pins={keyId:"fixture",coreDeployment:"c",coreSource:"c",farmDeployment:"f",farmSource:"f"};
const keys=generateKeyPairSync("ed25519");
function fixture(patch={},enable=true){
 const steps=[], expiry=day+1_000;
 const claim={...scope,...pins,domain:"farm-friend-roster-held-recovery-v1",issuedAt:day,expiresAt:expiry,requiredMembers:30,...patch};
 const bytes=Buffer.from(JSON.stringify(claim));
 const exact={...scope,expiresAt:expiry,payload:bytes.toString("base64url"),signature:sign(null,bytes,keys.privateKey).toString("base64url")};
 const sources={
 verifyOperatorRuntime:async()=>enable,lostBegin:{publicKey:keys.publicKey,pins},audit:async()=>{},
 core:{query:async (sql,args)=>{
  if(sql.includes("read_exact"))return {rows:[{escrow:exact}]};
  steps.push("core");
  assert.deepEqual(args,Object.values(scope).slice(0,0).concat(scope.actorId,scope.targetId,scope.parentId,scope.requestId,scope.kind,scope.dayStart,scope.operationId,scope.targetOperationId));
  return {rows:[{ack:{...scope,settled:true}}]};
 }},
 farm:{query:async (sql,args)=>{
  if(sql.includes("fence_for_exact"))return {rows:[{disposition:null}]};
  if(sql.includes("fence_lost_begin")){steps.push("fence");assert.equal(args[9],expiry);return {rows:[{fenced:true}]};}
  steps.push("mark");assert.match(sql,/record_lost_begin_end/);return {rows:[{recorded:true}]};
 }}
 };
 return {steps,sources};
}
test("reconciles an expired recovery-only signed escrow only after fencing the original Farm pair",async()=>{
 const f=fixture();
 assert.deepEqual(await recover(auth,f.sources),{settled:true,outcome:"NO_WRITE",receipt:null});
 assert.deepEqual(f.steps,["fence","core","mark"]);
});
test("denies wrong signed scope, expiry, or operator authorization before any write",async()=>{
 for(const [patch,enabled] of [[{targetOperationId:id(9)},true],[{expiresAt:day+20_000},true],[{coreDeployment:"evil"},true],[{},false]]){
  const f=fixture(patch,enabled);
  await assert.rejects(recover(auth,f.sources),/EVIDENCE_REQUIRED/);
  assert.deepEqual(f.steps,[]);
 }
});
