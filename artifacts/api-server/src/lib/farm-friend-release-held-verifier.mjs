import {createHash,verify} from "node:crypto";
const fields=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const encoded=/^[A-Za-z0-9_-]+$/;

/** Private, independently release-pinned verifier. The dedicated owner sink must
 * perform the exact INSERT / same-digest replay under the receipt schema; it
 * may not replace or extend the first persisted hold on conflicting retry. */
export function makeProductionHeldVerifier({pins, publicKey, storeVerifiedHold, clock=Date.now}) {
  if (!pins || publicKey?.type!=="public" || publicKey.asymmetricKeyType!=="ed25519" ||
      typeof storeVerifiedHold!=="function" || !Object.values(pins).every(v=>typeof v==="string"&&v.length>0))
    throw new Error("FARM_FRIEND_BATCH_DISABLED");
  const trusted=Object.freeze({...pins});
  return async function verifyAndPersistHeldGrant(pair,raw){
    if (typeof raw?.payload!=="string"||!encoded.test(raw.payload)||raw.payload.length>4096||
        typeof raw.signature!=="string"||!encoded.test(raw.signature)||raw.signature.length!==86) return null;
    const bytes=Buffer.from(raw.payload,"base64url");
    const signature=Buffer.from(raw.signature,"base64url");
    if (bytes.toString("base64url")!==raw.payload||signature.toString("base64url")!==raw.signature||
        !verify(null,bytes,publicKey,signature)) return null;
    let claim;
    try {claim=JSON.parse(bytes.toString("utf8"));} catch {return null;}
    if (!claim || typeof claim!=="object" || claim.domain!=="farm-friend-roster-held-release-v1" ||
        !["keyId","coreDeployment","coreSource","farmDeployment","farmSource"].every(k=>trusted[k]&&trusted[k]===claim[k]) ||
        !fields.every(k=>pair[k]!==undefined&&pair[k]===claim[k]) ||
        !["ASSIST","BORROW"].includes(pair.kind) ||
        claim.requiredMembers!==(pair.kind==="ASSIST"?30:50) ||
        ![claim.effectivePaidCrystals,claim.targetPaidCrystals].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647) ||
        !Number.isSafeInteger(claim.issuedAt)||!Number.isSafeInteger(claim.expiresAt)||
        claim.expiresAt-claim.issuedAt>15_000||claim.expiresAt<=claim.issuedAt||
        claim.issuedAt<pair.dayStart || claim.expiresAt>pair.dayStart+86_400_000) return null;
    const now=clock();
    if (claim.issuedAt>now||claim.expiresAt<=now) return null;
    const digest=createHash("sha256").update(bytes).digest("hex");
    const physical=await storeVerifiedHold(Object.freeze({...pair,heldDigest:digest,
      verifiedAtMs:now,expiresAtMs:claim.expiresAt,
      effectivePaidCrystals:claim.effectivePaidCrystals,targetPaidCrystals:claim.targetPaidCrystals}));
    if (physical?.persisted!==true || physical.heldDigest!==digest || physical.expiresAtMs!==claim.expiresAt ||
        !fields.every(k=>physical[k]===pair[k])) return null;
    return Object.freeze({...pair,persisted:true,expiresAt:claim.expiresAt,heldDigest:digest,effectivePaidCrystals:claim.effectivePaidCrystals,targetPaidCrystals:claim.targetPaidCrystals});
  };
}
