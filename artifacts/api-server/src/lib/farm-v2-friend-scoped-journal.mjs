import { makeCandidateJournalIssuer } from "./farm-v2-friend-candidate-issuer.mjs";
import { makeCandidateOpenBoundJournal } from "./farm-v2-friend-candidate-journal.mjs";
import { makeFarmScopedPeerProof } from "./farm-v2-friend-peer-proof.mjs";

const unavailable=()=>null;
/** Wire the existing capability issuer and journal to the narrow verifier
 * connection. Call only with server-derived pinned scope and a freshly
 * checked launch, never with a player's scope, keys or database parameters. */
export function makeFarmScopedCandidateJournal(deps){
 const now=deps.now??Date.now;
 const releaseProof=deps.releaseProof===true;
 const scopeMatches=(a,b)=>["marker","farmDeployment","coreDeployment","farmSource","coreSource",
   "farmHost","coreHost","profile"].every(k=>a?.[k]===b?.[k]);
 return async function open({request,launchToken,actorId,requestId,kind,scope}){
   if(!request||request.signal.aborted||(releaseProof!==(scope?.releaseProof===true))||scope?.actorId!==actorId||scope.profile!=="fixed664-qa"||
      !deps.runtimePool||!deps.verifierPool||deps.runtimePool===deps.verifierPool||
      !Array.isArray(deps.ambientPools)||deps.ambientPools.length<2||
      deps.ambientPools.some(p=>!p||p===deps.runtimePool||p===deps.verifierPool)||
      typeof deps.loadPinnedScope!=="function"||typeof deps.attestVerifierConnection!=="function"||
      typeof deps.verifyActiveLaunch!=="function"||typeof deps.resolvePinnedKeys!=="function")return null;
   const base=await deps.loadPinnedScope(scope);
   if(!base||(releaseProof&&base.expiresAt-now()>1800000)||base.profile!=="fixed664-qa"||base.marker!==scope.lease?.marker||
      base.farmDeployment!==scope.lease.farmDeployment||base.coreDeployment!==scope.lease.coreDeployment||
      base.farmSource!==scope.farmSource||base.coreSource!==scope.coreSource||
      "https://"+base.farmHost!==scope.farmOrigin||"https://"+base.coreHost!==scope.coreOrigin||
      now()>=Math.min(base.expiresAt,scope.sessionExpires,scope.signedCoreProofExpires))return null;
   const keys=await deps.resolvePinnedKeys(base);
   if(!keys||!scopeMatches(keys.pins,base)||keys.key?.type!=="public"||keys.farmSign?.type!=="private")return null;
   const checkScope=async()=>!request.signal.aborted&&now()<base.expiresAt&&await scope.checkPrivateScope();
   const verifyFreshCoreProof=makeFarmScopedPeerProof({
    scope:Object.freeze({...base,farmOrigin:scope.farmOrigin,coreOrigin:scope.coreOrigin,qaActors:scope.qaActors}),
    key:keys.key,fingerprint:keys.fingerprint,launchToken,sharedSecret:deps.coreSecret,sendPlatform:deps.sendPlatform,
    checkScope,now,
   });
   const issueJournalCapability=makeCandidateJournalIssuer({
    request,launchToken,verifyActiveLaunch:(r,t)=>deps.verifyActiveLaunch(r,t,scope),
    verifyFreshCoreProof,verifierPool:deps.verifierPool,runtimePool:deps.runtimePool,ambientPools:deps.ambientPools,
    attestVerifierConnection:deps.attestVerifierConnection,now,
   });
   const attestedVerifierQuery=async(sql,params)=>{
     const permitted=releaseProof?/^select farm_v2_friend_candidate_journal_v1\.record_release_hold\(/:/^select farm_v2_friend_candidate_journal_v1\.(bind_candidate_hold|mark_committed_child)\(/;
     if(!await checkScope()||!permitted.test(sql))
      throw Error("FARM_FRIEND_CANDIDATE_JOURNAL_CLOSED");
     const c=await deps.verifierPool.connect();
     try{
      if(!await deps.attestVerifierConnection(c,base)||!await checkScope())
       throw Error("FARM_FRIEND_CANDIDATE_JOURNAL_CLOSED");
      return await c.query(sql,params);
     }finally{c.release();}
   };
   const journal=makeCandidateOpenBoundJournal({
    pool:deps.runtimePool,ambientPools:deps.ambientPools,now,releaseProof,loadPinnedScope:()=>base,
    verifyPoolBinding:deps.verifyPoolBinding,issueJournalCapability,
    resolveEndAuthority:async pin=>scopeMatches(pin,base)?{...keys,attestedVerifierQuery}:unavailable(),
   });
   return journal({actorId,requestId,kind,scope});
 };
}
