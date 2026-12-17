import test from "node:test";
import assert from "node:assert/strict";
import { makeFarmFriendHostedReadiness,scopedFarmRuntimeCatalogSql } from "./player-runtime-readiness.mjs";
const n=Date.UTC(2026,11,17,6), a="55111111-aaaa-4aaa-8111-111111111111";
const b={profile:"fixed664-qa",appId:"qiankun-futian",farmOrigin:"https://farm-new-qa-example.vercel.app",
 coreOrigin:"https://core-new-qa-example.vercel.app",farmProject:"prj_yHLoOaazys2QKouxgRwWox4czYRy",
 coreProject:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",farmDeployment:"dpl_0123456789abcdefghijklmnopq",
 coreDeployment:"dpl_abcdefghijklmnopqrstuvwxyzZ",farmSource:"a".repeat(40),coreSource:"b".repeat(40),
 marker:"55777777-aaaa-4aaa-8777-222222222222",authRef:"jfedyxmfnhghwvszsycg",dbRole:"farm_v2_qa_friend_runtime",
 expiresAt:n+120000,qaActors:[a]};
const runtime={deployment:b.farmDeployment,source:b.farmSource,project:b.farmProject,environment:"preview",target:b.profile,origin:b.farmOrigin};
const inputs={kind:"ASSIST",requestId:"55444444-aaaa-4aaa-8444-222222222222",launchToken:"fvs1."+"A".repeat(43)};
for(const [mode,want] of [
 ["bad-pin","IMMUTABLE_SCOPE"],["production","LOCAL_RUNTIME_PROVENANCE"],["bad-origin","INVALID_CALL"],
 ["ambient","ISOLATED_NATIVE_WIRING"],["split-authority","ISOLATED_NATIVE_WIRING"],
 ["role-unavailable","ISOLATED_NATIVE_ROLE"],["not-dedicated-launch","ACTIVE_DEDICATED_LAUNCH"],
 ["peer-mismatch","SIGNED_PEER_PROVENANCE"],["owner-sink-missing","SCOPED_VERIFIER_AUTHORITY"],
 ["journal-wrong-request","DURABLE_JOURNAL_BOUNDARY"],
]) test(mode,async()=>{
 const calls=[];
 const pool={connect(){throw Error("not called: read-only fixture");},async query(q,params){
  calls.push("read-only-catalog");assert.equal(q,scopedFarmRuntimeCatalogSql);assert.equal(params,undefined);
  return {rows:[{runtime_ready:mode!=="role-unavailable"}]};
 }};
 const runHeldChild=()=>assert.fail("readiness must never run a mutation");
 const d={now:()=>n,readPinnedScope:async()=>mode==="bad-pin"?{...b,authRef:"wrong"}:b,readTrustedRuntimeAttestation:async()=>mode==="production"?{...runtime,environment:"production"}:runtime,
   candidatePool:pool,ambientPools:mode==="ambient"?[pool,{}]:[{},{}],runHeldChild,
   nativeEngine:{pool,authorityPool:mode==="split-authority"?{}:pool,withHeldChild:runHeldChild},
   async verifyActiveLaunch(request,token,scope){calls.push("existing-launch");assert.deepEqual(scope,{ref:b.authRef,appId:b.appId});assert.equal(token,inputs.launchToken);
     return {issuerRef:mode==="not-dedicated-launch"?"wrong":b.authRef,appId:b.appId,active:true,actorId:a,expiresAt:n+60000};},
   async verifyPairedCoreService(scope){calls.push("signed-peer");return {...scope,coreSource:mode==="peer-mismatch"?"0".repeat(40):scope.coreSource,appId:b.appId,trustedNamedService:true};},
   async verifyRemoteOwnerBridge(){calls.push("owner-boundary");return mode!=="owner-sink-missing";},
   journalProvider:{pool,async openVerifiedBinding(scope){calls.push("journal-read");return {...scope,pool,requestId:"55555555-aaaa-4aaa-8555-222222222222",
      journal:{read(){},seal(){assert.fail("readiness must not seal");},checkpoint(){assert.fail("readiness must not checkpoint");},putPlan(){assert.fail("readiness must not put");}},withBatchLock(){assert.fail("readiness must not acquire batch lock");}};}},
 };
 const origin=mode==="bad-origin"?b.coreOrigin:b.farmOrigin;
 assert.deepEqual(await makeFarmFriendHostedReadiness(d)(new Request(origin+"/api/farm/v2/friends/assist-all-proof",{method:"POST",headers:{Authorization:"Bearer "+inputs.launchToken}}),inputs),{ready:false,reason:want});
 if([ "bad-pin","production","bad-origin","ambient","split-authority"].includes(mode))assert.deepEqual(calls,[]);
 if(mode==="journal-wrong-request")assert.deepEqual(calls,["read-only-catalog","existing-launch","signed-peer","owner-boundary","journal-read"]);
});
