import {createHash} from "node:crypto";
import {makeProductionHeldVerifier} from "./farm-friend-release-held-verifier.mjs";
import {makeScopedCandidateHeldVerifier} from "./farm-v2-friend-held-ingress.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { makeCommittedEndEvidenceSigner, makeCommittedEndRecorder } from "./farm-v2-friend-committed-ack.mjs";
const app="qiankun-futian",profile="fixed664-qa";
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const dep=/^dpl_[a-zA-Z0-9]{20,40}$/,sha=/^[a-f0-9]{40}$/;
const host=x=>typeof x==="string"&&/^[a-z0-9-]+\.vercel\.app$/.test(x)&&!/(gwim8ol3j|r4kvz0i8s)/.test(x);
const deny=()=>{throw Error("FARM_FRIEND_CANDIDATE_JOURNAL_CLOSED")};
export const journalApplySql="select farm_v2_friend_candidate_journal_v1.invoke_capability($1,$2,$3::jsonb) as out";
const forbidden=new Set(["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]);

/** Unmounted candidate-only native journal provider. The dedicated pool/catalog
 * attestation must come from the private composition, never an HTTP body. */
export function makeCandidateOpenBoundJournal({
 pool,ambientPools,verifyPoolBinding,loadPinnedScope,issueJournalCapability,resolveEndAuthority,releaseProof=false,now=Date.now,
}){
 const validPool=()=>pool&&Array.isArray(ambientPools)&&ambientPools.length>=2&&
   ambientPools.every(p=>p&&p!==pool)&&typeof pool.connect==="function"&&typeof pool.query==="function";
 return async function openBoundJournal({actorId,requestId,kind,scope}){
  if(!validPool()||typeof verifyPoolBinding!=="function"||typeof loadPinnedScope!=="function"||typeof issueJournalCapability!=="function"||
     scope?.appId!==app||(releaseProof!==(scope?.releaseProof===true))||scope.profile!==profile||scope.actorId!==actorId||!id.test(actorId??"")||forbidden.has(actorId)||
     !id.test(requestId??"")||!["ASSIST","BORROW"].includes(kind)||!Array.isArray(scope.qaActors)||
     !scope.qaActors.includes(actorId)||typeof scope.checkPrivateScope!=="function")return null;
  const p=await loadPinnedScope(), l=scope.lease;
  if(p?.profile!==profile||!id.test(p.marker??"")||!host(p.farmHost)||!host(p.coreHost)||p.farmHost===p.coreHost||
     ![p.farmSource,p.coreSource].every(x=>sha.test(x??""))||![p.farmDeployment,p.coreDeployment].every(x=>dep.test(x??""))||
     p.farmDeployment===p.coreDeployment||scope.coreOrigin!=="https://"+p.coreHost||
     !l||l.marker!==p.marker||l.farmDeployment!==p.farmDeployment||l.coreDeployment!==p.coreDeployment)return null;
  const until=Math.min(p.expiresAt,l.expires,scope.sessionExpires,scope.signedCoreProofExpires);
  if(!Number.isSafeInteger(until)||until<=now()||(releaseProof&&p.expiresAt-now()>1800000)||!await scope.checkPrivateScope()||!await verifyPoolBinding(pool,p))return null;
  // The independently trusted issuer registers only a digest under this exact
  // login/pin. Never use the Farm login token as a journal capability.
  const cap=await issueJournalCapability(Object.freeze({...p,actorId,requestId,kind,expiresAt:until}));
  if(!cap||typeof cap.opaque!=="string"||!/^[-_A-Za-z0-9]{43}$/.test(cap.opaque)||
     cap.actorId!==actorId||cap.requestId!==requestId||cap.kind!==kind||cap.marker!==p.marker||
     !Number.isSafeInteger(cap.expiresAt)||cap.expiresAt>until||cap.expiresAt<=now()||cap.expiresAt-now()>120000||
     !await scope.checkPrivateScope())return null;
  const opaque=cap.opaque,expiresAt=cap.expiresAt;
  const tx=new AsyncLocalStorage();
  const live=async()=>expiresAt>now()&&await scope.checkPrivateScope();
  // SQL trusts its stored digest-bound identity, not caller scope parameters.
  const call=async(action,payload=null,client=tx.getStore()?.client??pool)=>{
   if(tx.getStore()?.active===false||!await live())deny();
   const q=await client.query(journalApplySql,[opaque,action,payload===null?null:JSON.stringify(payload)]);
   if(q.rows.length!==1)deny();
   return q.rows[0].out;
  };
  const exact=(a,r)=>{if(a!==actorId||r!==requestId)deny()};
  const entry=x=>{
   if(x===null)return null;
   if(x?.plan?.actorId!==actorId||x.plan.requestId!==requestId||
      (x.plan.kind??"BORROW")!==kind)deny();
   return x;
  };
  const needLock=()=>{if(tx.getStore()?.active!==true)deny()};
  const journal=Object.freeze({
   async read(a,r){exact(a,r);return entry(await call("read"));},
   async putPlan(plan){
    exact(plan?.actorId,plan?.requestId);
    if((plan.kind??"BORROW")!==kind)deny();
    const saved=entry(await call("put",plan));
    return saved??deny();
   },
   async checkpoint(a,r,progress){exact(a,r);needLock();if(!entry(await call("checkpoint",progress)))deny();},
   async seal(a,r,receipt){exact(a,r);needLock();const saved=entry(await call("seal",receipt));return saved?.receipt??deny();}
  });
  async function withBatchLock(key,run){
   if(key!=="farm-v2-candidate-friend-batch:"+actorId+":"+requestId||typeof run!=="function"||tx.getStore()||!await live())deny();
   const client=await pool.connect();
   const active={client,active:true};
   let reusable=false;
   try{
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const acquired=await call("lock",null,client);
    if(acquired!==true){
     if(acquired!==false)deny();
     await client.query("ROLLBACK");reusable=true;return null;
    }
    const result=await tx.run(active,run);
    if(tx.getStore()?.active===false||!await live())deny();
    await client.query("COMMIT");reusable=true;return result;
   }catch(error){
    try{await client.query("ROLLBACK");}catch{/* connection is discarded below */}
    throw error;
   }finally{active.active=false;client.release(!reusable);}
  }
  // Native child composition may recheck this before each authoritative child.
  async function checkBatchFence(){
   const state=tx.getStore();
   if(!state)return live();
   if(!state.active)return false;
   const c=state.client;
   return (await call("check-lock",null,c))===true;
  }
  // Internal receipt recovery read only. No app-table privileges are needed.
  async function readCommittedChild(targetId,dayStart){
   if(!id.test(targetId??"")||targetId===actorId||!scope.qaActors.includes(targetId)||
      !Number.isSafeInteger(dayStart)||dayStart<0||!await live())deny();
   const q=await pool.query("select farm_v2_friend_candidate_journal_v1.read_committed_child($1,$2::uuid,$3::bigint) as out",
     [opaque,targetId,dayStart]);
   if(q.rows?.length!==1||!await live())deny();
   const x=q.rows[0].out;
   if(x===null)return null;
   const r=x?.receipt;
   if(!id.test(x?.operationId??"")||!id.test(x?.targetOperationId??"")||x.operationId===x.targetOperationId||
      typeof x.coreSettled!=="boolean"||r?.oneClick!==true||typeof r.successful!=="boolean"||
      !Array.isArray(r.landIds)||r.landIds.length>(kind==="ASSIST"?5:2)||r.successful!==(r.landIds.length>0)||
      r.landIds.some(v=>!Number.isInteger(v)||v<(kind==="ASSIST"?1:2)||v>5)||new Set(r.landIds).size!==r.landIds.length)deny();
   return Object.freeze({operationId:x.operationId,targetOperationId:x.targetOperationId,coreSettled:x.coreSettled,
      receipt:Object.freeze({oneClick:true,successful:r.successful,landIds:Object.freeze([...r.landIds])})});
  }
  // Register only the durable OPEN pair. The authority connection holds the
  // owner ordering locks; the journal lock must remain on its own connection.
  async function registerHeldChild(client,claim){
   needLock();
   if(!client||client===pool||client===tx.getStore().client||typeof client.query!=="function"||
      claim?.actorId!==actorId||claim.parentId!==requestId||claim.kind!==kind||
      !id.test(claim.targetId??"")||claim.targetId===actorId||!scope.qaActors.includes(claim.targetId)||
      !id.test(claim.operationId??"")||!id.test(claim.targetOperationId??"")||
      claim.operationId===claim.targetOperationId||!Number.isSafeInteger(claim.dayStart)||claim.dayStart<0||
      !await checkBatchFence())deny();
   const q=await client.query(
     releaseProof?"select farm_v2_friend_candidate_journal_v1.register_release_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) as out":"select farm_v2_friend_candidate_journal_v1.register_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) as out",
     [opaque,claim.targetId,claim.dayStart,claim.operationId,claim.targetOperationId]);
   if(q.rows?.length!==1||typeof q.rows[0].out!=="boolean")deny();
   return q.rows[0].out;
  }
  async function runAssetTransaction(claim,compute,heldDigest){
   needLock();
   if(typeof compute!=="function"||(releaseProof?!/^[a-f0-9]{64}$/.test(heldDigest??""):heldDigest!==undefined)||claim?.actorId!==actorId||claim.parentId!==requestId||claim.kind!==kind||
      !id.test(claim.targetId??"")||claim.targetId===actorId||!scope.qaActors.includes(claim.targetId)||
      !id.test(claim.operationId??"")||!id.test(claim.targetOperationId??"")||
      claim.operationId===claim.targetOperationId||!Number.isSafeInteger(claim.dayStart)||claim.dayStart<0||
      !await checkBatchFence())deny();
   const client=await pool.connect();
   const args=[opaque,claim.targetId,claim.dayStart,claim.operationId,claim.targetOperationId,...(releaseProof?[heldDigest]:[])];
   const statement=releaseProof?"select farm_v2_friend_candidate_journal_v1.release_asset_tx($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid,$6,$7::jsonb) as out":"select farm_v2_friend_candidate_journal_v1.asset_tx($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid,$6::jsonb) as out";
   let reusable=false,commitAttempted=false;
   try{
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const open=await client.query(statement,[...args,null]);
    const snap=open.rows?.length===1&&open.rows[0].out;
    if(!snap||!snap.actor||!snap.target||!Array.isArray(snap.lands)||snap.lands.length>5)deny();
    const patch=await compute(snap);
    if(!patch||!Array.isArray(patch.lands)||!patch.interaction||!await checkBatchFence())deny();
    const expected=patch.lands.map(l=>l.id).sort((a,b)=>a-b);
    const saved=await client.query(statement,[...args,JSON.stringify(patch)]);
    const receipt=saved.rows?.length===1&&saved.rows[0].out;
    if(!receipt||receipt.oneClick!==true||receipt.successful!==(expected.length>0)||
       !Array.isArray(receipt.landIds)||JSON.stringify(receipt.landIds)!==JSON.stringify(expected))deny();
    commitAttempted=true;
    await client.query("COMMIT");
    reusable=true;
    return receipt;
   }catch(error){
    try{await client.query("ROLLBACK");reusable=!commitAttempted;}catch{/* drop uncertain client */}
    throw error;
   }finally{client.release(!reusable);}
  }
  const authority=typeof resolveEndAuthority==="function"?await resolveEndAuthority(Object.freeze(p)):null;
  const endPins={farmDeployment:p.farmDeployment,coreDeployment:p.coreDeployment};
  const checkEndScope=async()=>await live()&&await checkBatchFence();
  const canConfirm=authority?.farmSign?.type==="private"&&authority.key?.type==="public"&&
   typeof authority.attestedVerifierQuery==="function";
  const recorder=!releaseProof&&canConfirm?
   makeCommittedEndRecorder({
    cap,pins:endPins,
    key:authority.key,fingerprint:authority.fingerprint,attestedVerifierQuery:authority.attestedVerifierQuery,
    readCommittedChild,now,checkPrivateScope:checkEndScope,
   }):null;
  const signer=!releaseProof&&canConfirm?makeCommittedEndEvidenceSigner({
   pins:endPins,cap,coreVerify:authority.key,coreFingerprint:authority.fingerprint,
   farmSign:authority.farmSign,farmFingerprint:authority.farmFingerprint,
   readCommittedChild,now,checkPrivateScope:checkEndScope,
  }):null;
  const held=!releaseProof&&canConfirm?makeScopedCandidateHeldVerifier({
   pins:{...endPins,marker:p.marker,issuerOrigin:"https://"+p.coreHost,keyId:authority.fingerprint,environmentSlug:profile},
   key:authority.key,cap,attestedVerifierQuery:authority.attestedVerifierQuery,checkScope:checkEndScope,now,
  }):null;
  const verifyHeldGrant=held?async (claim,reply)=>{
   if(claim?.actorId!==actorId||claim.parentId!==requestId||claim.kind!==kind||
      !scope.qaActors.includes(claim.targetId)||!await checkEndScope())return null;
   return held(claim,reply);
  }:undefined;
  const releaseHeld=releaseProof&&canConfirm?makeProductionHeldVerifier({
   pins:{keyId:authority.fingerprint,coreDeployment:p.coreDeployment,coreSource:p.coreSource,
     farmDeployment:p.farmDeployment,farmSource:p.farmSource},publicKey:authority.key,clock:now,
   async storeVerifiedHold(h){
    if(h.actorId!==actorId||h.parentId!==requestId||h.kind!==kind||!scope.qaActors.includes(h.targetId)
       ||h.expiresAtMs>expiresAt||!await checkEndScope())return null;
    const capDigest=createHash("sha256").update(opaque,"utf8").digest("hex");
    const {rows}=await authority.attestedVerifierQuery(
     "select farm_v2_friend_candidate_journal_v1.record_release_hold($1,$2::jsonb,$3,$4,$5) as out",
     [capDigest,JSON.stringify(h),h.heldDigest,h.verifiedAtMs,h.expiresAtMs]);
    return rows?.length===1&&rows[0].out===true&&await checkEndScope()?{...h,persisted:true}:null;
   }
  }):null;
  const verifyReleaseHeldGrant=releaseHeld?async (pair,reply)=>{
   if(pair?.actorId!==actorId||pair.parentId!==requestId||pair.kind!==kind||
      !scope.qaActors.includes(pair.targetId)||!await checkEndScope())return null;
   return releaseHeld(pair,reply);
  }:undefined;

  // Do not pass the launch token into the signed pair or database verifier.
  const recordCommittedEnd=recorder?({launchToken:_,...pair},proof)=>recorder(pair,proof):undefined;
  const readAndSignFarmEvidence=signer?(challenge,{launchToken:_,...pair})=>signer(challenge,pair):undefined;
  return Object.freeze({pool,journal,withBatchLock,checkBatchFence,readCommittedChild,registerHeldChild,runAssetTransaction,verifyHeldGrant,recordCommittedEnd,readAndSignFarmEvidence,verifyReleaseHeldGrant});
 }
}
