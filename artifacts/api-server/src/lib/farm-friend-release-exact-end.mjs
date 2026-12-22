import {createHash} from "node:crypto";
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
  const p=entry?.disposition;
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
    "select farm_v2_friend_batch_release.record_exact_end($1,$2,$3) as recorded",[p.operationId,p.targetOperationId,p.heldDigest]);
  if (ack?.recorded!==true) throw pending();
  await sources.audit({...audit,phase:"complete",outcome:p.outcome});
  return {settled:true,outcome:p.outcome,receipt:p.receipt};
}
