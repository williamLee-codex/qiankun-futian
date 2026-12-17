import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {test} from "node:test";
const source=async()=>stripTypeScriptTypes((await readFile(new URL("./farm-v2-friend-candidate-end-transport.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,""));
const id=n=>"11111111-1111-4111-8111-"+(""+n).padStart(12,"0");
for(const mode of ["settled","two-hop","proof-denied","wrong-origin","ordinary","lost-ack","writer-committed","writer-unsigned","writer-local-denied"])test("pinned candidate End transport "+mode,async()=>{
 const src=await source();
 const load=new Function("d","const {process,farmV2PlatformFetch,farmV2PlatformConnection,farmV2OperationBridgeHeaders}=d;"+src.replace(/^export /gm,"")+";return makeFarmCandidateEndTransport");
 const calls=[],proofs=[],writes=[];
 const writer=mode.startsWith("writer-");
 const base=new URL("https://private-core.vercel.app"), farmDeployment="dpl_ABCDEFGHIJKLMNOPQRSTUV";
 const env={VERCEL_ENV:mode==="ordinary"?"production":"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",VERCEL_DEPLOYMENT_ID:farmDeployment,FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0",FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",FARM_V2_FRIEND_HOSTED_PREVIEW:"0"};
 const make=load({process:{env},farmV2PlatformConnection:()=>({base,secret:"test",sessionSecret:"test",sessionSecretHeader:"x-farm-v2-shared-secret"}),farmV2OperationBridgeHeaders:()=>({"x-farm-v2-shared-secret":"test"}),
 async farmV2PlatformFetch(url,o){
  assert.equal(url.href,base.origin+"/api/replit/farm-v2/friends/fixed664-qa/authorization");
  assert.equal(o.redirect,"error");
  assert.equal(o.method,"POST");
  assert.equal(o.cache,"no-store");
  assert.equal(o.headers.Accept,writer?"application/vnd.qiankun.farm-friend-committed-ack+json":undefined);
  const p=JSON.parse(o.body);
  calls.push(p);
  assert.equal(p.launchToken,body.launchToken);
  assert.equal(p.operationId,body.operationId);
  assert.equal(p.targetOperationId,body.targetOperationId);
  assert.equal(Object.hasOwn(p,"actorId"),false);
  if(calls.length===1)return Response.json(mode==="settled"?{settled:true}:{challenge:"signed.challenge"});
  assert.equal(p.farmProof,"signed.proof");
  if(mode==="lost-ack")throw Error("unconfirmed");
  return Response.json(writer&&mode!=="writer-unsigned"?{settled:true,settlementProof:"signed.ack"}:{settled:true});
 }});
 const body={actorId:id(1),targetId:id(2),parentId:id(3),requestId:"farm-assist-all:1:"+id(4),kind:"ASSIST",dayStart:1,operationId:id(5),targetOperationId:id(6),launchToken:"fvs1."+"a".repeat(43)};
 const f=make({coreOrigin:mode==="wrong-origin"?"https://other.vercel.app":base.origin,farmDeployment, checkPrivateScope:async()=>true, async readAndSignFarmEvidence(challenge,exact){proofs.push(challenge);assert.deepEqual(exact,body);if(mode==="proof-denied")throw Error("no receipt");return "signed.proof"},
  recordCommittedEnd:writer?async(exact,proof)=>{assert.deepEqual(exact,body);writes.push(proof);return mode==="writer-committed";}:undefined});
 assert.equal(await f(body),["settled","two-hop","writer-committed"].includes(mode));
 assert.deepEqual(calls.map(c=>c.phase),["wrong-origin","ordinary"].includes(mode)?[]:["settled","proof-denied"].includes(mode)?["end-start"]:["end-start","end-confirm"]);
 assert.equal(proofs.length,writer||["two-hop","proof-denied","lost-ack"].includes(mode)?1:0);
 assert.deepEqual(writes,writer&&mode!=="writer-unsigned"?["signed.ack"]:[]);
});
