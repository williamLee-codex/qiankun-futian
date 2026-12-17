import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {issueSql,makeCandidateJournalIssuer} from "./farm-v2-friend-candidate-issuer.mjs";

const actorId="c415a130-6f53-4f87-817b-23a9569c4201";
const input={actorId,marker:"c415a130-6f53-4f87-817b-23a9569c4202",
  requestId:"c415a130-6f53-4f87-817b-23a9569c4203",kind:"ASSIST",
  farmDeployment:"dpl_"+"a".repeat(22),coreDeployment:"dpl_"+"b".repeat(22),
  farmSource:"a".repeat(40),coreSource:"b".repeat(40),expiresAt:13_000};
function setup(overrides={}){
  const launchToken="fvs1."+"V".repeat(43), calls=[];
  let clock=10_000;
  const client={query:async(...args)=>{calls.push(args);return {rows:[{issued:true}]}},release(){calls.push("released")}};
  const deps={
    request:new Request("https://farm.example",{headers:{authorization:"Bearer "+launchToken}}),launchToken,
    verifyActiveLaunch:async()=>({active:true,appId:"qiankun-futian",actorId,issuerRef:"jfedyxmfnhghwvszsycg",expiresAt:12_000}),
    verifyFreshCoreProof:async pins=>({...pins,expiresAt:11_000}),
    runtimePool:{},ambientPools:[{},{}],verifierPool:{connect:async()=>client},
    attestVerifierConnection:async conn=>conn===client,now:()=>clock,
  };
  return {issue:makeCandidateJournalIssuer({...deps,...overrides}),calls,client,tick:v=>{clock=v}};
}
test("binds exact command, hashes a separate opaque token and caps native expiry by Core",async()=>{
  const {issue,calls}=setup();
  const result=await issue(input);
  assert.equal(result.expiresAt,11_000);
  assert.match(result.opaque,/^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(calls,[[issueSql,[createHash("sha256").update(result.opaque).digest(),input.marker,actorId,input.requestId,input.kind,11_000]],"released"]);
});
test("rejects expired login, wrong Core request, and non-attested connection before issuing",async()=>{
  for(const [overrides,expected] of [
    [{verifyActiveLaunch:async()=>null},[]],
    [{verifyFreshCoreProof:async pins=>({...pins,requestId:actorId,expiresAt:11_000})},[]],
    [{attestVerifierConnection:async()=>false},["released"]],
  ]){
    const {issue,calls}=setup(overrides);
    assert.equal(await issue(input),null);
    assert.deepEqual(calls,expected);
  }
});
test("never returns a capability on native error or crossing proof expiry before native write",async()=>{
  const late=setup({attestVerifierConnection:async()=>{late.tick(11_000);return true}});
  assert.equal(await late.issue(input),null);
  assert.deepEqual(late.calls,["released"]);
  const failed=setup();
  failed.client.query=async()=>{throw Error("function does not exist")};
  assert.equal(await failed.issue(input),null);
  assert.deepEqual(failed.calls,["released"]);
});
