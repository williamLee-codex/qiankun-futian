const SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const fields = Object.freeze([
 "actorId","audience","coreDeployment","dayStart","farmDeployment","issuedAtMs","issuerOrigin","keyId","kind",
 "marker","operationId","parentId","requestId","required","targetId","targetOperationId","validUntilMs",
]);
const bindSql = "SELECT public.farm_v2_friend_batch_bind_verified_hold_candidate_v1($1::jsonb,$2::text,$3::text,$4::text) AS bound";

/** Unmounted composition root for a dedicated trusted owner service. The
 * callback used by the Ed25519 verifier is private and cannot be called with
 * request JSON. Pass the real reviewed makeVerifyAndBindHeldGrant factory:
 * not a callback which merely claims it verified body fields. */
export function makeCandidatePrivateHeldOwnerVerifier({
 makeVerifyAndBindHeldGrant, pins, publicKey, ownerPool, farmSource, coreSource, now,
}) {
 if(typeof makeVerifyAndBindHeldGrant!=="function"||typeof ownerPool?.connect!=="function"||
    !SHA.test(farmSource??"")||!SHA.test(coreSource??"")) throw Error("CANDIDATE_HELD_OWNER_NOT_CONFIGURED");
 const verified=makeVerifyAndBindHeldGrant({pins,publicKey,now,persistVerifiedOwnerDigest});
 if(typeof verified!=="function")throw Error("CANDIDATE_HELD_OWNER_NOT_CONFIGURED");
 return verified;

 async function persistVerifiedOwnerDigest({transcript,digest}) {
  if(!transcript||typeof transcript!=="object"||!SHA256.test(digest??"")||
     !fields.every(field=>Object.hasOwn(transcript,field)))return null;
  const minimal=Object.fromEntries(fields.map(field=>[field,transcript[field]]));
  let conn;
  try {
   conn=await ownerPool.connect();
   await conn.query("BEGIN");
   const result=await conn.query(bindSql,[JSON.stringify(minimal),digest,farmSource,coreSource]);
   const row=result?.rows?.length===1?result.rows[0]?.bound:null;
   if(!row||Object.keys(row).sort().join()!=="digest,operationId,validUntilMs"||row.digest!==digest||
      row.operationId!==minimal.operationId||row.validUntilMs!==minimal.validUntilMs){
    await conn.query("ROLLBACK");conn.release();conn=undefined;return null;
   }
   const committed=await conn.query("COMMIT");
   if(committed?.command!=="COMMIT")throw Error("CANDIDATE_HELD_OWNER_UNCONFIRMED");
   conn.release();conn=undefined;
   return {...row,committed:true};
  } catch {
   if(conn){try{await conn.query("ROLLBACK");}catch{}finally{try{conn.release(true);}catch{}}}
   // No raw SQL, signature, DSN, or private evidence leaves the verifier.
   return null;
  }
 }
}
