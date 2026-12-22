import {bindFarmQaReleaseChild} from "./farm-v2-friend-qa-release-child.mjs";
import type {FriendReleasePair} from "./farm-friend-production-binder.mjs";
import {verifyScopedFarmFriendRuntime} from "./farm-v2-friend-runtime-catalog.mjs";
import {farmAuthorityContext} from "./farm-v2-authority-context";
import {planRestrictedFriendAssets} from "./farm-v2-friend-restricted-asset-plan";
import {isCandidateFriendDatabase,tryRunCandidateFriendDatabase,type CandidateFriendDatabase} from "./farm-v2-friend-candidate-db";
import {makeCandidateFriendLaunchVerifier} from "./farm-v2-friend-candidate-launch";
import {makeFarmCandidateEndTransport} from "./farm-v2-friend-candidate-end-transport";
import {startOfFarmDay} from "../../../qiankun-farm/src/game/v2/timeRuntime";
import {friendBatchChildId,type BatchChildAction,type FriendBatchKind} from "./farm-v2-borrow-all";
import {withFarmFriendAuthority,type CandidateHeldGrantScope,type CandidateHeldEndScope,type CandidateAssetScope,type CandidateRegisterChild} from "./farm-v2-friend-authority";
import {mutateFarmV2FriendBatchCandidate,type FriendBatchCandidateLease} from "./farm-v2-friend-actions";
import {makeFriendBatchPlayerService,type FriendBatchInvocation} from "./farm-v2-friend-player-batch";
import type {farmV2PlatformFetch} from "./farm-v2-platform-fetch";

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const t=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const refused=()=>new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
type RunRestrictedAssetTransaction=(claim:Readonly<CandidateAssetScope>,compute:(snapshot:unknown)=>Promise<unknown>,heldDigest?:string)=>Promise<unknown>;
type ReadCommittedChild=(targetId:string,dayStart:number)=>Promise<{
 readonly operationId:string; readonly targetOperationId:string;
 readonly coreSettled:boolean; readonly receipt:unknown;
}|null>;
const result=(x:unknown,kind:FriendBatchKind)=>{
 const r=x as {oneClick?:boolean;successful?:boolean;landIds?:number[]}|null;
 if(r?.oneClick!==true||typeof r.successful!=="boolean"||!Array.isArray(r.landIds)||
     r.successful!==(r.landIds.length>0)||r.landIds.length>(kind==="ASSIST"?5:2)||
     new Set(r.landIds).size!==r.landIds.length||
     r.landIds.some(n=>!Number.isInteger(n)||n<(kind==="ASSIST"?1:2)||n>5))throw refused();
 return {successful:r.successful,landIds:[...r.landIds]};
};
/** Existing native authority and debit / reward engine, bound to one verified
 * candidate invocation. The caller must have already checked its immutable
 * pair, signed lease, pristine scope and complete authorized QA actor list. */
export function bindNativeCandidateFriendBatchChild(input:{
  database:CandidateFriendDatabase;
  actorId:string; launchToken:string; requestId:string; kind:FriendBatchKind;
  qaActors:ReadonlySet<string>;
  coreOrigin:string; lease:Omit<FriendBatchCandidateLease,"dayStart"|"parentId">;
  checkPrivateScope:()=>Promise<boolean>;
  scopedTransport?:typeof farmV2PlatformFetch;
  readCommittedChild?:ReadCommittedChild;
  registerHeldChild?:CandidateRegisterChild;
  runAssetTransaction?:RunRestrictedAssetTransaction;
  recordCommittedEnd?:(scope:Readonly<CandidateHeldEndScope>,proof:string)=>Promise<boolean>;
  settleHeldChild:(scope:Readonly<CandidateHeldEndScope>)=>Promise<boolean>;
  verifyHeldGrant:(scope:Readonly<CandidateHeldGrantScope>,raw:unknown)=>Promise<number|null>;
}):Pick<FriendBatchInvocation,"mutateHeldChild"|"readChildReceipt">{
 const {actorId,launchToken,requestId,kind,qaActors,database}=input;
 if(!isCandidateFriendDatabase(database))throw refused();
 const {pool}=database;
 if(!id.test(actorId)||!id.test(requestId)||!t.test(launchToken)||
    !qaActors.has(actorId)||!["ASSIST","BORROW"].includes(kind))throw refused();
 const origin=new URL(input.coreOrigin);
 if(origin.origin!==input.coreOrigin||origin.protocol!=="https:"||!origin.hostname.endsWith(".vercel.app")||
   origin.hostname.includes("r4kvz0i8s")||origin.hostname.includes("gwim8ol3j"))throw refused();
 function exact(action:BatchChildAction){
  const {targetId,expectedFarmDayStart}=action;
  if(action.actorId!==actorId||targetId===actorId||!id.test(targetId)||!qaActors.has(targetId)||
    !Number.isSafeInteger(expectedFarmDayStart)||expectedFarmDayStart<0||
    startOfFarmDay(expectedFarmDayStart)!==expectedFarmDayStart||
    action.requestId!==friendBatchChildId(actorId,requestId,targetId,kind))throw refused();
  return "farm-"+kind.toLowerCase()+"-all:"+expectedFarmDayStart+":"+action.requestId;
 }
  async function recoverEndForReceipt(a:BatchChildAction,key:string){
    const pending=()=>new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
    const exactArgs=[actorId,a.targetId,requestId,key,kind,a.expectedFarmDayStart];
    const {rows}=await pool.query(
      `SELECT p.operation_id AS "operationId",p.target_operation_id AS "targetOperationId",
        (x.core_settled_at IS NOT NULL AND y.core_settled_at IS NOT NULL) AS "coreSettled"
        FROM public.farm_v2_friend_batch_pair_v1 p
        JOIN public.farm_v2_authorization_attempt x ON x.id=p.operation_id AND x.user_id=p.actor_id::text
          AND x.request_id=p.request_id AND x.action='FRIEND:'||p.kind
        JOIN public.farm_v2_authorization_attempt y ON y.id=p.target_operation_id AND y.user_id=p.target_id::text
          AND y.request_id=p.request_id AND y.action=x.action
        WHERE p.actor_id=$1 AND p.target_id=$2 AND p.parent_id=$3 AND p.request_id=$4
          AND p.kind=$5 AND p.day_start=$6 AND x.state IN ('SETTLED','FENCED') AND y.state IN ('SETTLED','FENCED')
          AND (x.core_settled_at IS NULL)=(y.core_settled_at IS NULL)
        LIMIT 2`,exactArgs);
    const [pair]=rows;
    if(rows.length!==1||!id.test(pair?.operationId??"")||!id.test(pair?.targetOperationId??"")||
       pair.operationId===pair.targetOperationId||typeof pair.coreSettled!=="boolean")throw pending();
    if(pair.coreSettled)return;
    // No second economic action. Pair must already have durable local final state.
    // If the local result of the original COMMIT is not known, the separate
    // operator reconciliation path remains required; never release by age.
    if(typeof input.settleHeldChild!=="function"||!await input.checkPrivateScope())throw pending();
    const settled=await input.settleHeldChild(Object.freeze({
       actorId,targetId:a.targetId,kind,parentId:requestId,requestId:key,dayStart:a.expectedFarmDayStart,
       operationId:pair.operationId,targetOperationId:pair.targetOperationId,launchToken
    }));
    if(settled!==true||!await input.checkPrivateScope())throw pending();
    const saved=await pool.query(
      `WITH matched AS MATERIALIZED (
         SELECT x.id FROM public.farm_v2_authorization_attempt x
         JOIN public.farm_v2_friend_batch_pair_v1 p ON
           ((x.id=p.operation_id AND x.user_id=p.actor_id::text) OR (x.id=p.target_operation_id AND x.user_id=p.target_id::text))
         WHERE p.actor_id=$1 AND p.target_id=$2 AND p.parent_id=$3 AND p.request_id=$4 AND p.kind=$5
           AND p.day_start=$6 AND p.operation_id=$7 AND p.target_operation_id=$8
           AND x.request_id=p.request_id AND x.action='FRIEND:'||p.kind AND x.state IN ('SETTLED','FENCED')
         ORDER BY x.id FOR UPDATE OF x
       )
       UPDATE public.farm_v2_authorization_attempt x SET core_settled_at=coalesce(x.core_settled_at,now())
       WHERE x.id IN (SELECT id FROM matched) AND (SELECT count(*) FROM matched)=2`,
      [...exactArgs,pair.operationId,pair.targetOperationId]);
    if(saved.rowCount!==2)throw pending();
  }

 async function readChildReceipt(a:BatchChildAction){
  const key=exact(a);
  if(!await input.checkPrivateScope())throw refused();
  if(input.readCommittedChild){
   const saved=await input.readCommittedChild(a.targetId,a.expectedFarmDayStart);
   if(!await input.checkPrivateScope())throw refused();
   if(saved===null)return null;
   if(!id.test(saved.operationId)||!id.test(saved.targetOperationId)||
      saved.operationId===saved.targetOperationId||typeof saved.coreSettled!=="boolean")
    throw new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
   if(!saved.coreSettled){
    const pending=()=>new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
    if(!input.recordCommittedEnd||!await input.settleHeldChild(Object.freeze({
      actorId,targetId:a.targetId,kind,parentId:requestId,requestId:key,dayStart:a.expectedFarmDayStart,
      operationId:saved.operationId,targetOperationId:saved.targetOperationId,launchToken,
    }))||!await input.checkPrivateScope())throw pending();
    const after=await input.readCommittedChild(a.targetId,a.expectedFarmDayStart);
    if(!after||after.coreSettled!==true||after.operationId!==saved.operationId||
      after.targetOperationId!==saved.targetOperationId||!await input.checkPrivateScope())throw pending();
    return result(after.receipt,kind);
   }
   return result(saved.receipt,kind);
  }
  const {rows:[r]}=await pool.query(
    "SELECT action,response,transaction_state FROM public.farm_v2_mutation WHERE user_id=$1 AND request_id=$2",[actorId,key]);
  if(!r||r.transaction_state!=="COMPLETED")return null;
  if(r.action!==`FRIEND:${kind}:${a.targetId}:AUTO`)throw refused();
  const saved=result(r.response,kind);
  await recoverEndForReceipt(a,key);
  return saved;
 }
 return {
  readChildReceipt,
  async mutateHeldChild(a,loadRoster){
   const key=exact(a);
   const prior=await readChildReceipt(a);
   if(prior)return prior;
   // The restricted role never falls back to the owner-only mutation path.
   const scoped=input.readCommittedChild?input.runAssetTransaction:undefined;
   const register=scoped?input.registerHeldChild:undefined;
   if(input.readCommittedChild&&(!scoped||!register||!input.recordCommittedEnd||
      process.env.FARM_V2_TALISMAN_ENABLED==="1"))throw refused();
   if(startOfFarmDay(Date.now())!==a.expectedFarmDayStart)throw new Error("BORROW_ALL_FARM_DAY_ROLLED");
   const op={userId:actorId,targetId:a.targetId,kind,launchToken,requestId:key,
    expectedFarmDayStart:a.expectedFarmDayStart,
    batch:{parentId:requestId,dayStart:a.expectedFarmDayStart},
    candidate:{database,coreOrigin:input.coreOrigin,live:input.checkPrivateScope,scopedTransport:input.scopedTransport,
      registerHeldChild:register,verifyHeldGrant:input.verifyHeldGrant,settleHeldChild:input.settleHeldChild}};
   try{
    return result(await withFarmFriendAuthority(op,validUntil=>{
      if(!validUntil||validUntil<=Date.now())throw refused();
      if(scoped){
        const auth=farmAuthorityContext.getStore();
        const targetOperationId=auth?.participants?.find(x=>x.userId===a.targetId)?.operationId;
        if(!auth||auth.userId!==actorId||!targetOperationId||auth.targetQualification===undefined)throw refused();
        const {qualification:actorQualification,targetQualification}=auth;
        const claim={actorId,targetId:a.targetId,kind,parentId:requestId,requestId:key,dayStart:a.expectedFarmDayStart,
         operationId:auth.operationId,targetOperationId};
        return scoped(claim,async snapshot=>{
          const roster=await loadRoster();
          if(Date.now()>=validUntil||!await input.checkPrivateScope())throw refused();
          return planRestrictedFriendAssets({snapshot,claim,roster,actorQualification,targetQualification,now:Date.now(),
            revisedSpiritRules:process.env.FARM_V2_VERIFIED_SPIRIT_CHANCES==="1"});
        });
      }
      return mutateFarmV2FriendBatchCandidate(op,loadRoster,
        {...input.lease,parentId:requestId,dayStart:a.expectedFarmDayStart,expires:Math.min(input.lease.expires,validUntil)},database);
    }),kind);
   }catch(error){
    const receipt=await readChildReceipt(a);
    if(receipt)return receipt;
    throw error;
   }
  }
 };
}

type TrustedCandidateCall=Pick<FriendBatchInvocation,
  "actorId"|"appId"|"sessionExpires"|"signedCoreProofExpires"|"qaActors"|"roster"|"profile"|"checkPrivateScope"> & {
  coreOrigin:string;farmOrigin:string;farmSource:string;coreSource:string;releaseProof?:boolean;
  scopedTransport?:typeof farmV2PlatformFetch;
  lease:Omit<FriendBatchCandidateLease,"dayStart"|"parentId">;
  verifyHeldGrant:(scope:Readonly<CandidateHeldGrantScope>,raw:unknown)=>Promise<number|null>;
  readAndSignFarmEvidence:(challenge:string,scope:Readonly<CandidateHeldEndScope>)=>Promise<string>;
};
/** Composition root for an exact candidate only. The issuer and persistent
 * RLS journal/lock are mandatory server adapters, not options supplied by the
 * player. Missing provider, pins, candidate DB function or Core routes stop
 * execution. The existing ordinary single-friend endpoint never calls this. */
export function composeNativeCandidatePlayerBatch(deps:{
  database:CandidateFriendDatabase;
  readAttestedIdentityPin:Parameters<typeof makeCandidateFriendLaunchVerifier>[0]["readAttestedIdentityPin"];
  verifySignedCandidateInvocation(request:Request, launchToken:string,input:{requestId:string;kind:FriendBatchKind}):Promise<TrustedCandidateCall|null>;
  openBoundJournal(input:{request:Request;launchToken:string;actorId:string;requestId:string;kind:FriendBatchKind;scope:TrustedCandidateCall}):
    Promise<(Pick<FriendBatchInvocation,"journal"|"withBatchLock">&{pool:CandidateFriendDatabase["pool"];checkBatchFence():Promise<boolean>;readCommittedChild:ReadCommittedChild;
      registerHeldChild?:CandidateRegisterChild; runAssetTransaction?:RunRestrictedAssetTransaction;
      verifyHeldGrant?:(claim:Readonly<CandidateHeldGrantScope>,reply:unknown)=>Promise<number|null>;
      verifyReleaseHeldGrant?:(claim:Readonly<FriendReleasePair>,reply:unknown)=>Promise<(FriendReleasePair&{persisted:true;expiresAt:number;heldDigest:string;effectivePaidCrystals:number;targetPaidCrystals:number})|null>;
      recordCommittedEnd?:(scope:Readonly<CandidateHeldEndScope>,proof:string)=>Promise<boolean>;
      readAndSignFarmEvidence?:(challenge:string,scope:Readonly<CandidateHeldEndScope>)=>Promise<string|null>})|null>;
}){
 function enabled(){
  return isCandidateFriendDatabase(deps.database)&&typeof deps.readAttestedIdentityPin==="function"&&process.env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1==="1"&&process.env.VERCEL_ENV==="preview"&&
    process.env.VERCEL_TARGET_ENV==="fixed664-qa"&&process.env.VERCEL_PROJECT_ID==="prj_yHLoOaazys2QKouxgRwWox4czYRy"&&
    process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1==="0"&&process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1==="0"&&
    process.env.FARM_V2_FRIEND_HOSTED_PREVIEW==="0";
 }
 const run=makeFriendBatchPlayerService({
   enabled,now:Date.now,
   async open(request,input){
     if(!await verifyScopedFarmFriendRuntime(deps.database.pool))return null;
     const scope=await deps.verifySignedCandidateInvocation(request,input.launchToken,{requestId:input.requestId,kind:input.kind});
     if(!scope||typeof scope.readAndSignFarmEvidence!=="function"||scope.profile!=="fixed664-qa"||scope.lease.farmDeployment!==process.env.VERCEL_DEPLOYMENT_ID||
        Date.now()>=Math.min(scope.lease.expires,scope.signedCoreProofExpires,scope.sessionExpires)||!await scope.checkPrivateScope())
       return null;
     const who=await makeCandidateFriendLaunchVerifier({
       readAttestedIdentityPin:deps.readAttestedIdentityPin,
       scopedTransport:scope.scopedTransport,
       scope:{farmOrigin:scope.farmOrigin,coreOrigin:scope.coreOrigin,farmSource:scope.farmSource,coreSource:scope.coreSource,
         farmDeployment:scope.lease.farmDeployment,coreDeployment:scope.lease.coreDeployment,
         qaActors:scope.qaActors,expiresAt:Math.min(scope.lease.expires,scope.signedCoreProofExpires,scope.sessionExpires)},
     })(request,input.launchToken);
     if(!who||who.actorId!==scope.actorId||who.appId!==scope.appId)return null;
     const journal=await deps.openBoundJournal({request,launchToken:input.launchToken,actorId:scope.actorId,requestId:input.requestId,kind:input.kind,scope:Object.freeze({...scope,sessionExpires:who.expiresAt})});
     if(!journal||journal.pool!==deps.database.pool||typeof journal.checkBatchFence!=="function"||
       typeof journal.readCommittedChild!=="function"||
       (typeof journal.recordCommittedEnd==="function"&&typeof journal.readAndSignFarmEvidence!=="function"))return null;
     // Inside an active batch, every child rechecks the native lock connection.
     const checkPrivateScope=async()=>await scope.checkPrivateScope()&&await journal.checkBatchFence();
     // Direct read of the pinned journal, not the normal child function: the
     // latter can settle Core for an already committed but unsettled pair.
     const peekSettledChildReceipt=async(a:BatchChildAction)=>{
       if(a.actorId!==scope.actorId||a.targetId===a.actorId||!scope.qaActors.includes(a.targetId)||
          a.requestId!==friendBatchChildId(a.actorId,input.requestId,a.targetId,input.kind)||
          !Number.isSafeInteger(a.expectedFarmDayStart)||startOfFarmDay(a.expectedFarmDayStart)!==a.expectedFarmDayStart||
          !await checkPrivateScope())throw refused();
       const saved=await journal.readCommittedChild(a.targetId,a.expectedFarmDayStart);
       if(!await checkPrivateScope())throw refused();
       if(!saved||!saved.coreSettled)return null;
       if(!id.test(saved.operationId)||!id.test(saved.targetOperationId)||saved.operationId===saved.targetOperationId)throw refused();
       return result(saved.receipt,input.kind);
     };
     if(scope.releaseProof===true){
       if(process.env.FARM_FRIEND_QA_RELEASE_PROOF_V1!=="1"||!journal.registerHeldChild||!journal.runAssetTransaction||
          !journal.verifyReleaseHeldGrant||journal.recordCommittedEnd||journal.readAndSignFarmEvidence)return null;
       const child=await bindFarmQaReleaseChild({
         input:{...input,actorId:scope.actorId},request,scope:{...scope,sessionExpires:who.expiresAt},db:deps.database.pool,journal,
         checkLive:checkPrivateScope,deriveChildId:friendBatchChildId,
         compute:(p:Omit<Parameters<typeof planRestrictedFriendAssets>[0],"revisedSpiritRules">)=>planRestrictedFriendAssets({...p,
           revisedSpiritRules:process.env.FARM_V2_VERIFIED_SPIRIT_CHANCES==="1"}),
         audit:(row:unknown)=>console.info("farm_friend_release_qa_exact_operation",row)
       });
       return {...scope,...journal,...child,peekSettledChildReceipt,checkPrivateScope,sessionExpires:who.expiresAt,requestId:input.requestId,kind:input.kind,
         signedCoreProofExpires:Math.min(scope.lease.expires,scope.signedCoreProofExpires)};
     }
     if(process.env.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1")return null;

     const child=bindNativeCandidateFriendBatchChild({...input,database:deps.database,actorId:scope.actorId,qaActors:new Set(scope.qaActors),
       coreOrigin:scope.coreOrigin,lease:scope.lease,checkPrivateScope,readCommittedChild:journal.readCommittedChild,
       scopedTransport:scope.scopedTransport,
       recordCommittedEnd:journal.recordCommittedEnd,registerHeldChild:journal.registerHeldChild,runAssetTransaction:journal.runAssetTransaction,
       settleHeldChild:makeFarmCandidateEndTransport({
          coreOrigin:scope.coreOrigin,farmDeployment:scope.lease.farmDeployment,checkPrivateScope,
          scopedTransport:scope.scopedTransport,
          recordCommittedEnd:journal.recordCommittedEnd,
          async readAndSignFarmEvidence(challenge,exact){
           if(journal.recordCommittedEnd)return (await journal.readAndSignFarmEvidence?.(challenge,exact))??"";
           return scope.readAndSignFarmEvidence(challenge,exact);
          },
       }),
       async verifyHeldGrant(exact,reply){
        const provider=journal.runAssetTransaction?journal.verifyHeldGrant:scope.verifyHeldGrant;
        if(typeof provider!=="function")return null;
        const until=await provider(exact,reply);
        return typeof until==="number"&&until<=Math.min(scope.signedCoreProofExpires,scope.sessionExpires,who.expiresAt)?until:null;
       }});
     return {...scope,...journal,...child,peekSettledChildReceipt,checkPrivateScope,sessionExpires:who.expiresAt,requestId:input.requestId,kind:input.kind,
       signedCoreProofExpires:Math.min(scope.lease.expires,scope.signedCoreProofExpires)};
   }
 });
 return async (...args: Parameters<typeof run>)=>{
   if(!enabled())return run(...args);
   return await tryRunCandidateFriendDatabase(deps.database,()=>run(...args)) ??
     Response.json({error:"FRIEND_BATCH_ATTEMPT_UNCONFIRMED"},{status:503,headers:{"Cache-Control":"private, no-store"}});
 };
}
