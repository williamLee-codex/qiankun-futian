import {createHash,randomBytes} from "node:crypto";

export const issueSql = "select farm_v2_friend_candidate_journal_v1.issue_bound_capability($1::bytea,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bigint) as issued";
const token=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const excluded=new Set(["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]);

/** Private, unmounted candidate composition. Trusted adapters verify fresh
 * fvs1 and a separately signed Core proof; never accept parsed client claims.
 * The attestation checks this actual verifier connection, not a config URL. */
export function makeCandidateJournalIssuer({
  request,launchToken,verifyActiveLaunch,verifyFreshCoreProof,verifierPool,runtimePool,
  ambientPools,attestVerifierConnection,now=Date.now,
}) {
  return async function issueJournalCapability(input) {
    let connection;
    try {
      const {actorId,marker,requestId,kind,farmDeployment,coreDeployment,farmSource,coreSource,expiresAt}=input;
      if (!request || request.signal.aborted || !token.test(launchToken) ||
          request.headers.get("authorization")!=="Bearer "+launchToken ||
          ![actorId,marker,requestId].every(x=>typeof x==="string"&&uuid.test(x)) ||
          excluded.has(actorId) || !["ASSIST","BORROW"].includes(kind) ||
          !Number.isSafeInteger(expiresAt) || expiresAt<=now() ||
          !runtimePool || !verifierPool || verifierPool===runtimePool ||
          !Array.isArray(ambientPools) || ambientPools.length<2 ||
          ambientPools.some(p=>!p || p===verifierPool))return null;
      const identity=await verifyActiveLaunch(request,launchToken);
      if (identity?.actorId!==actorId || identity.active!==true ||
          identity.appId!=="qiankun-futian" || identity.issuerRef!=="jfedyxmfnhghwvszsycg" ||
          !Number.isSafeInteger(identity.expiresAt) || identity.expiresAt<=now())return null;
      const pins=Object.freeze({actorId,marker,requestId,kind,farmDeployment,coreDeployment,farmSource,coreSource});
      const core=await verifyFreshCoreProof(pins,request.signal);
      if (!core || Object.entries(pins).some(([key,value])=>!value||core[key]!==value) ||
          !Number.isSafeInteger(core.expiresAt) || core.expiresAt<=now())return null;
      connection=await verifierPool.connect();
      if (await attestVerifierConnection(connection,pins)!==true)return null;
      const t=now(),deadline=Math.min(expiresAt,identity.expiresAt,core.expiresAt,t+120_000);
      if (!Number.isSafeInteger(t) || deadline<=t || request.signal.aborted)return null;
      const opaque=randomBytes(32).toString("base64url");
      const digest=createHash("sha256").update(opaque,"utf8").digest();
      // The six-argument, deadline-bound ABI is required. There is deliberately
      // no fallback to the existing five-argument issuer.
      const result=await connection.query(issueSql,[digest,marker,actorId,requestId,kind,deadline]);
      if (result.rows.length!==1 || result.rows[0].issued!==true || deadline<=now() || request.signal.aborted)return null;
      return Object.freeze({opaque,marker,actorId,requestId,kind,expiresAt:deadline});
    } catch { return null; }
    finally {try {connection?.release();} catch { /* refuse no new capability here */ }}
  };
}
