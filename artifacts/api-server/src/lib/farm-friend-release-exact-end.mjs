import {createHash,verify} from "node:crypto";
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keys=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const refused=()=>new Error("FARM_FRIEND_RECOVERY_EVIDENCE_REQUIRED");
const pending=()=>new Error("FARM_FRIEND_RECOVERY_AWAITING_BOTH_ENDS");

/** Private operator job only. Both connects must be independently attested and
 * limited to the candidate EXECUTE-only ABI. Do not expose as HTTP. */
export async function recoverProductionFriendPair({operationId,caseId,operator,evidence}, sources) {
  if (!id.test(operationId) || !/^[A-Za-z0-9._:-]{1,120}$/.test(caseId) ||
      typeof operator!=="string"||!operator.trim()||typeof evidence!=="string"||!evidence.trim()||
      await sources.verifyOperatorRuntime()!==true) throw refused();
  const audit={caseId,operator,evidenceDigest:createHash("sha256").update(evidence).digest("hex"),operationId};
  await sources.audit({...audit,phase:"attempt"});
  // pg.query autocommits this one statement (no connection shared with caller).
  // Wait for the complete response before requesting any Core settlement.
  const {rows:[entry]}=await sources.farm.query(
    "select farm_v2_friend_batch_release.fence_for_exact_end($1) as disposition",[operationId]);
  let p=entry?.disposition;
  let recoveredLostBegin=false;
  if (!p && sources.lostBegin) {
    const {rows:[found]}=await sources.core.query(
      "select public.farm_v2_read_exact_friend_batch_begin_recovery($1) as escrow",[operationId]);
    const signed=found?.escrow;
    const {publicKey,pins}=sources.lostBegin;
    if (!signed || typeof signed.payload!=="string" || !/^[A-Za-z0-9_-]{1,4096}$/.test(signed.payload) ||
        typeof signed.signature!=="string" || !/^[A-Za-z0-9_-]{86}$/.test(signed.signature) ||
        publicKey?.type!=="public" || publicKey.asymmetricKeyType!=="ed25519") throw refused();
    const data=Buffer.from(signed.payload,"base64url"),sig=Buffer.from(signed.signature,"base64url");
    if (data.toString("base64url")!==signed.payload || sig.toString("base64url")!==signed.signature ||
        !verify(null,data,publicKey,sig)) throw refused();
    let claim;
    try{claim=JSON.parse(data.toString("utf8"));}catch{throw refused();}
    if (claim?.domain!=="farm-friend-roster-held-recovery-v1" || claim.operationId!==operationId ||
        !keys.every(k=>claim[k]!==undefined&&claim[k]===signed[k]) ||
        !["keyId","coreDeployment","coreSource","farmDeployment","farmSource"].every(k=>pins?.[k]&&pins[k]===claim[k]) ||
        !Number.isSafeInteger(signed.expiresAt)||claim.expiresAt!==signed.expiresAt||
        !Number.isSafeInteger(claim.issuedAt)||claim.issuedAt> Date.now()||claim.expiresAt<=claim.issuedAt||
        claim.expiresAt-claim.issuedAt>15000||claim.issuedAt<claim.dayStart||claim.expiresAt>claim.dayStart+86400000||
        claim.requiredMembers!==(claim.kind==="ASSIST"?30:50)) throw refused();
    const digest=createHash("sha256").update(data).digest("hex");
    // Expired evidence may release only after the exact original native Farm
    // permits are durably fenced and without hold/receipt. It cannot mint assets.
    const {rows:[fenced]}=await sources.farm.query(
      "select farm_v2_friend_batch_release.fence_lost_begin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as fenced",
      [...keys.map(k=>claim[k]),digest,claim.expiresAt]);
    if(fenced?.fenced!==true) throw refused();
    recoveredLostBegin=true;
    p={...claim,heldDigest:digest,outcome:"NO_WRITE",receipt:null};
  }
  if (!p || p.operationId!==operationId || ![p.actorId,p.targetId,p.parentId,p.targetOperationId].every(v=>id.test(v)) ||
      p.actorId===p.targetId||p.operationId===p.targetOperationId||
      !["ASSIST","BORROW"].includes(p.kind)||!Number.isSafeInteger(p.dayStart)||
      !new RegExp("^farm-"+p.kind.toLowerCase()+"-all:"+p.dayStart+":[a-f0-9-]{36}$").test(p.requestId)||
      !/^[a-f0-9]{64}$/.test(p.heldDigest)||!["COMMITTED","NO_WRITE"].includes(p.outcome)) throw refused();
  await sources.audit({...audit,phase:"farm-fenced",outcome:p.outcome});
  const {rows:[done]}=await sources.core.query(
    "select public.farm_v2_end_friend_batch_release_child($1,$2,$3,$4,$5,$6,$7,$8) as ack", keys.map(k=>p[k]));
  if (done?.ack?.settled!==true || !keys.every(k=>done.ack[k]===p[k])) throw pending();
  const {rows:[ack]}=await sources.farm.query(
    recoveredLostBegin?"select farm_v2_friend_batch_release.record_lost_begin_end($1,$2,$3) as recorded":
    "select farm_v2_friend_batch_release.record_exact_end($1,$2,$3) as recorded",[p.operationId,p.targetOperationId,p.heldDigest]);
  if (ack?.recorded!==true) throw pending();
  await sources.audit({...audit,phase:"complete",outcome:p.outcome});
  return {settled:true,outcome:p.outcome,receipt:p.receipt};
}

// Closed operator candidate for a registered pair whose Core Begin never
// committed. No synthetic held digest or signature: the exact native Farm
// fence is read from one attested connection and the Core tombstone ACK
// from the other. No player-facing caller or automatic fallback.
export async function recoverRegisteredNoBeginFriendPair({pair,caseId,operator,evidence},sources){
 if(!pair||![pair.actorId,pair.targetId,pair.parentId,pair.operationId,pair.targetOperationId].every(v=>typeof v==="string"&&id.test(v))||
    pair.actorId===pair.targetId||pair.operationId===pair.targetOperationId||!["ASSIST","BORROW"].includes(pair.kind)||
    !Number.isSafeInteger(pair.dayStart)||pair.dayStart<0||typeof pair.requestId!=="string"||
    !new RegExp("^farm-"+pair.kind.toLowerCase()+"-all:"+pair.dayStart+":[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$").test(pair.requestId)||
    !/^[A-Za-z0-9._:-]{1,120}$/.test(caseId)||typeof operator!=="string"||!operator.trim()||
    typeof evidence!=="string"||!evidence.trim()||await sources.verifyOperatorRuntime()!==true)throw refused();
 const exact=Object.freeze(Object.fromEntries(keys.map(k=>[k,pair[k]])));
 const args=keys.map(k=>exact[k]),audit={caseId,operator,evidenceDigest:createHash("sha256").update(evidence).digest("hex"),operationId:pair.operationId};
 const matches=(v,outcome)=>v?.outcome===outcome&&keys.every(k=>v[k]===exact[k]);
 await sources.audit({...audit,phase:"attempt-no-begin"});
 const fenced=await sources.farm.query("select farm_v2_friend_batch_release.fence_registered_no_begin($1,$2,$3,$4,$5,$6,$7,$8) as disposition",args);
 const disposition=fenced?.rows?.length===1?fenced.rows[0].disposition:null;
 if(!matches(disposition,"FENCED_NO_WRITE_NO_HOLD"))throw refused();
 if(await sources.verifyOperatorRuntime()!==true)throw pending();
 const core=await sources.core.query("select farm_core_friend_fence_release.tombstone_registered_no_begin($1,$2,$3,$4,$5,$6,$7,$8,$9) as ack",[...args,JSON.stringify(disposition)]);
 const ack=core?.rows?.length===1?core.rows[0].ack:null;
 if(!matches(ack,"NO_BEGIN_TOMBSTONED")||ack.settled!==true)throw pending();
 if(await sources.verifyOperatorRuntime()!==true)throw pending();
 const farm=await sources.farm.query("select farm_v2_friend_batch_release.record_registered_no_begin($1,$2,$3,$4,$5,$6,$7,$8,$9) as recorded",[...args,JSON.stringify(ack)]);
 if(farm?.rows?.length!==1||farm.rows[0].recorded!==true)throw pending();
 await sources.audit({...audit,phase:"complete-no-begin",outcome:"NO_WRITE"});
 return {settled:true,outcome:"NO_WRITE",receipt:null};
}
