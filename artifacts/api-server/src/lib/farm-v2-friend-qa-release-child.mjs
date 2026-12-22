import {randomUUID} from "node:crypto";
import {bindProductionFriendBatchChild} from "./farm-friend-production-binder.mjs";
const closed=()=>Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");

/** Same planner ports and native QA assets. No Core HTTP End: an independent
 * operator must complete the exact SQL pair. A committed-but-unsettled receipt
 * is deliberately pending; subsequent reads never repeat the mutation. */
export async function bindFarmQaReleaseChild({input,request,scope,db,journal,checkLive,deriveChildId,compute,audit=()=>{}}){
 if(scope?.profile!=="fixed664-qa"||scope.releaseProof!==true||typeof scope.scopedTransport!=="function"||
    !scope.qaActors?.includes(scope.actorId)||scope.actorId!==input.actorId||
    typeof journal.verifyReleaseHeldGrant!=="function"||typeof journal.registerHeldChild!=="function"||
    typeof journal.runAssetTransaction!=="function"||typeof journal.readCommittedChild!=="function"||
    typeof compute!=="function"||typeof checkLive!=="function")throw closed();
 const qualifications=new Map();
 const live=async()=>Date.now()<Math.min(scope.lease.expires,scope.sessionExpires,scope.signedCoreProofExpires)&&await checkLive();
 const target=async p=>{
  if(p.actorId!==input.actorId||p.parentId!==input.requestId||p.kind!==input.kind||
    p.targetId===p.actorId||!scope.qaActors.includes(p.targetId)||!await live())throw closed();
 };
 return bindProductionFriendBatchChild(input,{
  verifyRuntime:live,
  verifyCoreLaunch:async token=>{
   if(token!==input.launchToken||!await live())throw closed();
   return {actorId:scope.actorId,appId:scope.appId};
  },
  deriveChildId,
  async readPair(p){
   await target(p);
   const row=await journal.readCommittedChild(p.targetId,p.dayStart);
   if(!row)return null;
   return {...p,operationId:row.operationId,targetOperationId:row.targetOperationId,
    state:"COMMITTED",coreSettled:row.coreSettled,durableFinalized:true,receipt:row.receipt};
  },
  async registerHeldChild(p){
   await target(p);
   const pair={...p,operationId:randomUUID(),targetOperationId:randomUUID()};
   const c=await db.connect();
   let reusable=false;
   try{
    const created=await journal.registerHeldChild(c,pair);
    reusable=true;
    if(created!==true)return null;
    // Private, non-secret exact operation ID for the independently attested
    // operator to recover. Never include launch tokens or signed envelopes.
    audit({operationId:pair.operationId,stage:"qa-release-pair-registered"});
    return {...pair,created:true};
   }finally{c.release(!reusable);}
  },
  async beginRosterHeldChild(p,token){
   await target(p);
   if(token!==input.launchToken)throw closed();
   const {targetId,parentId,requestId,kind,dayStart,operationId,targetOperationId}=p;
   const reply=await scope.scopedTransport(new URL("/api/replit/farm-v2/friends/fixed664-qa/release-proof-begin",scope.coreOrigin),{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({launchToken:token,targetId,parentId,requestId,kind,dayStart,operationId,targetOperationId}),signal:request?.signal
   });
   if(!reply.ok||!await live())throw closed();
   return reply.json();
  },
  async verifyAndPersistHeldGrant(p,raw){
   await target(p);
   const h=await journal.verifyReleaseHeldGrant(p,raw);
   if(h&&await live())qualifications.set(p.operationId,h);
   return h;
  },
  async runAssetTransaction(p,loadRoster){
   await target(p);
   const h=qualifications.get(p.operationId);qualifications.delete(p.operationId);
   if(!h||h.expiresAt<=Date.now())throw closed();
   return journal.runAssetTransaction(p,async snapshot=>{
    const roster=await loadRoster();
    if(h.expiresAt<=Date.now()||!await live())throw closed();
    return compute({snapshot,claim:p,roster,actorQualification:h.effectivePaidCrystals,targetQualification:h.targetPaidCrystals,now:Date.now()});
   },h.heldDigest);
  },
  // No fake ACK and no fall-back old candidate HTTP settlement. The audited
  // exact SQL operator path fences/ends/records the same native pair separately;
  // only a later durable read may report coreSettled:true.
  settleHeldChild:async()=>null,recordCommittedEnd:async()=>false
 });
}
