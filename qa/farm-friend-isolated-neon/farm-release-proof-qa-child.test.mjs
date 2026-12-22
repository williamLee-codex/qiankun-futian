import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {bindFarmQaReleaseChild} from "../../artifacts/api-server/src/lib/farm-v2-friend-qa-release-child.mjs";
import {makeProductionHeldVerifier} from "../../artifacts/api-server/src/lib/farm-friend-release-held-verifier.mjs";

test("release QA composition calls new BEGIN, preserves committed/pending pair and replays only after exact End",async()=>{
 const actorId="55111111-aaaa-4aaa-8111-111111111111",targetId="55222222-aaaa-4aaa-8222-111111111111",
  parentId="55444444-aaaa-4aaa-8444-222222222222",launchToken="fvs1."+"A".repeat(43);
 const now=Date.now(),dayStart=Math.floor((now+10800000)/86400000)*86400000-10800000;
 const child="55555555-aaaa-4aaa-8555-555555555555",kind="ASSIST";
 const input={actorId,requestId:parentId,kind,launchToken};
 const action={actorId,targetId,requestId:child,expectedFarmDayStart:dayStart};
 const {privateKey,publicKey}=generateKeyPairSync("ed25519");
 const pins={keyId:createHash("sha256").update(publicKey.export({format:"der",type:"spki"})).digest("hex"),
  farmDeployment:"dpl_0123456789abcdefghijklmnopq",coreDeployment:"dpl_abcdefghijklmnopqrstuvwxyzZ",farmSource:"a".repeat(40),coreSource:"b".repeat(40)};
 let registered,committed,writes=0,begin=0,stored=0,gate=true,wrongDomain=true;
 const receipt={oneClick:true,successful:true,landIds:[1]};
 const scope={actorId,qaActors:[actorId,targetId],appId:"qiankun-futian",profile:"fixed664-qa",releaseProof:true,
  coreOrigin:"https://existing-qa-core.vercel.app",lease:{expires:now+60000},sessionExpires:now+60000,signedCoreProofExpires:now+60000,
  scopedTransport:async(url,init)=>{
    begin++;assert.equal(url.pathname,"/api/replit/farm-v2/friends/fixed664-qa/release-proof-begin");
    const body=JSON.parse(init.body);assert.equal(body.launchToken,launchToken);
    assert.deepEqual(Object.keys(body).sort(),["dayStart","kind","launchToken","operationId","parentId","requestId","targetId","targetOperationId"]);
    assert.equal(body.operationId,registered.operationId);const issuedAt=Date.now();
    const raw=Buffer.from(JSON.stringify({...registered,...pins,domain:wrongDomain?"phg1":"farm-friend-roster-held-release-v1",requiredMembers:30,effectivePaidCrystals:0,targetPaidCrystals:0,issuedAt,expiresAt:issuedAt+14000}));
    return Response.json({payload:raw.toString("base64url"),signature:sign(null,raw,privateKey).toString("base64url")});
  }};
 const journal={
  registerHeldChild:async(_c,p)=>{if(registered)return false;registered=p;return true;},
  readCommittedChild:async()=>committed??null,
  verifyReleaseHeldGrant:makeProductionHeldVerifier({pins,publicKey,storeVerifiedHold:async h=>{stored++;return {...h,persisted:true};}}),
  runAssetTransaction:async(p,compute,digest)=>{assert.equal(p.operationId,registered.operationId);assert.match(digest,/^[a-f0-9]{64}$/);await compute({});writes++;committed={operationId:p.operationId,targetOperationId:p.targetOperationId,coreSettled:false,receipt};return receipt;}
 };
 const open=()=>bindFarmQaReleaseChild({input,scope,db:{connect:async()=>({release(){}})},journal,
  checkLive:async()=>gate,deriveChildId:()=>child,compute:()=>({})});
 // Old signature cannot authorize or persist release assets.
 let service=await open();
 await assert.rejects(service.mutateHeldChild(action,async()=>({})),/RECOVERY_REQUIRED/);
 assert.equal(stored,0);assert.equal(writes,0);
 await assert.rejects(service.mutateHeldChild(action,async()=>({})),/RECOVERY_REQUIRED/);
 assert.equal(begin,1,"uncertain original pair is never replayed with new permits");
 // Separate fixture pair for valid new-domain case.
 registered=undefined;wrongDomain=false;service=await open();
 await assert.rejects(service.mutateHeldChild(action,async()=>({})),/RECOVERY_REQUIRED/);
 assert.equal(writes,1);assert.equal(stored,1);
 await assert.rejects(service.mutateHeldChild(action,async()=>({})),/RECOVERY_REQUIRED/);
 assert.equal(writes,1);
 committed.coreSettled=true; // Represents independently observed operator completion, not an HTTP claim.
 assert.deepEqual(await service.readChildReceipt(action),{successful:true,landIds:[1]});
 assert.deepEqual(await service.mutateHeldChild(action,async()=>({})),{successful:true,landIds:[1]});
 assert.equal(writes,1);assert.equal(begin,2);
 gate=false;await assert.rejects(service.readChildReceipt(action),/DISABLED/);
});
