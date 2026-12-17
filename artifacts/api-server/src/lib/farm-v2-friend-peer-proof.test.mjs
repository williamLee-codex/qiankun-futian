import {makeFarmScopedCandidateJournal} from "./farm-v2-friend-scoped-journal.mjs";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync} from "node:crypto";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {makeFarmScopedPeerProof,verifyCandidateCorePeerProof} from "./farm-v2-friend-peer-proof.mjs";
const peerModule=process.env.CANDIDATE_CORE_PEER_MODULE;
const makeScopedCoreFriendPeerProof=peerModule?(await import(pathToFileURL(peerModule))).makeScopedCoreFriendPeerProof:null;
const now=Date.UTC(2026,11,17,6),expiresAt=now+50000;
const id=n=>"55111111-0123-4100-8000-"+String(n).padStart(12,"0");
const actorId=id(2),marker=id(1),requestId=id(5),launchToken="fvs1."+"a".repeat(43);
const proofPath="/api/replit/farm-v2/friends/fixed664-qa/peer-proof";
const farmOrigin="https://farm-fixture-verified.vercel.app",coreOrigin="https://core-fixture-verified.vercel.app";
const farmDeployment="dpl_SomeFarm123456789012345",coreDeployment="dpl_SomeCore123456789012345";
const farmSource="a".repeat(40),coreSource="b".repeat(40);
const coreScope={actorIds:[actorId],farmOrigin,coreOrigin,farmDeployment,coreDeployment,buildSha:coreSource,farmBuildSha:farmSource,marker,expiresAt};
const local={profile:"fixed664-qa",qaActors:[actorId],farmOrigin,coreOrigin,farmDeployment,coreDeployment,farmSource,coreSource,marker,expiresAt};
const expected={actorId,marker,farmDeployment,coreDeployment,farmSource,coreSource,requestId,kind:"ASSIST"};
test("real Core signer and Farm verifier bind a fresh proof to the exact candidate, challenge and request",{skip:!peerModule},async()=>{
 const keys=generateKeyPairSync("ed25519"),fingerprint=createHash("sha256").update(keys.publicKey.export({type:"spki",format:"der"})).digest("hex");
 const route=makeScopedCoreFriendPeerProof({now:()=>now,resolvePinnedSigner:async()=>({scope:coreScope,key:keys.privateKey,fingerprint})});
 let ask,proof,calls=0;
 const obtain=makeFarmScopedPeerProof({scope:local,key:keys.publicKey,fingerprint,launchToken,sharedSecret:"isolated-test",
  now:()=>now,checkScope:async()=>true,async sendPlatform(url,init){
   calls++;assert.equal(url.href,coreOrigin+proofPath);
   assert.equal(init.redirect,"error");assert.equal(init.headers["x-farm-v2-shared-secret"],"isolated-test");
   ask=JSON.parse(init.body);assert.equal(ask.launchToken,launchToken);
   const result=await route(new Request(url,init),{...coreScope,actorId},coreScope);
   proof=(await result.clone().json()).proof;
   return result;
  }});
 const got=await obtain(expected,new AbortController().signal);
 assert.equal(got.actorId,actorId);
 assert.equal(got.expiresAt,now+30000);
 assert.equal(calls,1);
 assert.equal(await obtain({...expected,coreSource:"f".repeat(40)}),null);
 assert.equal(calls,1);
 const verifyArgs={key:keys.publicKey,fingerprint,expected,scopeExpires:expiresAt,now,coreOrigin,farmOrigin,challenge:ask.challenge};
 assert.equal(verifyCandidateCorePeerProof(proof,{...verifyArgs,challenge:"b".repeat(43)}),null);
 assert.equal(verifyCandidateCorePeerProof(proof,{...verifyArgs,now:now+30000}),null);
 assert.equal(verifyCandidateCorePeerProof(proof,{...verifyArgs,expected:{...expected,requestId:id(6)}}),null);
 assert.equal(verifyCandidateCorePeerProof(proof,{...verifyArgs,expected:{...expected,actorId:id(8)}}),null);
 assert.equal(verifyCandidateCorePeerProof(proof,{...verifyArgs,coreOrigin:"https://prod-example.vercel.app"}),null);
});
test("new Core peer proof is consumed by the scoped journal capability issuer, not merely by a fixture verifier",{skip:!peerModule},async()=>{
 const keys=generateKeyPairSync("ed25519"),farm=generateKeyPairSync("ed25519");
 const fingerprint=createHash("sha256").update(keys.publicKey.export({type:"spki",format:"der"})).digest("hex");
 const farmFingerprint=createHash("sha256").update(farm.publicKey.export({type:"spki",format:"der"})).digest("hex");
 const proof=makeScopedCoreFriendPeerProof({now:()=>now,resolvePinnedSigner:async()=>({scope:coreScope,key:keys.privateKey,fingerprint})});
 const stored={...local,coreHost:new URL(coreOrigin).hostname,farmHost:new URL(farmOrigin).hostname};
 const scope={...local,actorId,appId:"qiankun-futian",sessionExpires:expiresAt,signedCoreProofExpires:expiresAt,
  lease:{...local,expires:expiresAt},checkPrivateScope:async()=>true};
 const calls=[];
 const runtimePool={connect(){throw Error("not executing transactional assets in this test");},query(){throw Error("no raw table calls");}};
 const verifierPool={async connect(){return {release(){},async query(sql,args){
  calls.push("capability");assert.match(sql,/issue_bound_capability/);
  assert.equal(args[0].length,32);assert.deepEqual(args.slice(1),[marker,actorId,requestId,"ASSIST",now+30000]);
  return {rows:[{issued:true}]};
 }}}};
 const open=makeFarmScopedCandidateJournal({runtimePool,verifierPool,ambientPools:[{},{}],now:()=>now,
  loadPinnedScope:async()=>stored,
  verifyPoolBinding:async pool=>pool===runtimePool,
  verifyActiveLaunch:async(_r,t)=>t!==launchToken?null:
   {active:true,actorId,appId:"qiankun-futian",issuerRef:"jfedyxmfnhghwvszsycg",expiresAt},
  attestVerifierConnection:async()=>true,
  resolvePinnedKeys:async()=>({pins:stored,key:keys.publicKey,fingerprint,farmSign:farm.privateKey,farmFingerprint}),
  coreSecret:"test-only",sendPlatform:async(url,init)=>proof(new Request(url,init),{...coreScope,actorId},coreScope),
 });
 const request=new Request(farmOrigin+"/api/farm/v2/friends/assist-all-proof",{method:"POST",headers:{authorization:"Bearer "+launchToken}});
 const result=await open({request,launchToken,actorId,requestId,kind:"ASSIST",scope});
 assert.ok(result?.journal&&result?.verifyHeldGrant&&result?.runAssetTransaction);
 assert.deepEqual(calls,["capability"]);
 assert.equal(await open({request,launchToken,actorId,requestId,kind:"ASSIST",scope:{...scope,farmSource:"f".repeat(40)}}),null);
 assert.deepEqual(calls,["capability"]);
});
