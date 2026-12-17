import { createHash } from "node:crypto";
import { getExchangeRate } from "../../../qiankun-farm/src/game/v2/canonicalEconomyData";

type Identity = { memberId: string; requestId: string; occurredAt: number; completed: boolean };
type HarvestProof = { landId: number; creditedQuantity: number; newcomerExtraQuantity?: number };
type IncomeProof = { reason: string; direction: string; currency: string; action: string; landId: number; cropsConsumed: number; rewardQuantity: number };
const harvestPointsPerCrop = [10, 33, 78, 65, 70, 780] as const;
const memberUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const safeComponent = /^[A-Za-z0-9._:-]{1,120}$/;
function validIdentity(identity: Identity) {
  return identity.completed === true && memberUuid.test(identity.memberId) && safeComponent.test(identity.requestId) && Number.isSafeInteger(identity.occurredAt) && identity.occurredAt > 0 && identity.occurredAt <= 864e13;
}
function earning(board: "harvest" | "income", id: Identity, part: string, points: number) {
  const sourceKey = createHash("sha256").update(JSON.stringify([board, id.memberId, id.requestId, part])).digest("hex");
  return { board, memberId: id.memberId, sourceKey, occurredAt: new Date(id.occurredAt).toISOString(), points };
}
export function harvestRankEvent(id: Identity, proof: HarvestProof, part: string) {
  if (!validIdentity(id) || !safeComponent.test(part)) return null;
  const { landId, creditedQuantity, newcomerExtraQuantity } = proof;
  if (!Number.isInteger(landId) || landId < 1 || landId > 6 || !Number.isSafeInteger(creditedQuantity) || newcomerExtraQuantity === void 0 || !Number.isSafeInteger(newcomerExtraQuantity) || newcomerExtraQuantity < 0 || newcomerExtraQuantity >= creditedQuantity) return null;
  const points = (creditedQuantity - newcomerExtraQuantity) * harvestPointsPerCrop[landId - 1]!;
  if (!Number.isSafeInteger(points) || points <= 0) return null;
  return earning("harvest", id, part, points);
}
export function incomeRankEvent(id: Identity, proof: IncomeProof) {
  if (!validIdentity(id) || proof.reason !== "farm_crop_reward" || proof.direction !== "credit" || proof.currency !== "coin") return null;
  const match = /^crop-exchange:([1-6]):([1-9][0-9]{0,9})$/.exec(proof.action);
  if (!match || Number(match[1]) !== proof.landId || !Number.isSafeInteger(proof.cropsConsumed) || proof.cropsConsumed <= 0 || Number(match[2]) > 2147483647 || proof.cropsConsumed > Number(match[2]) || !Number.isSafeInteger(proof.rewardQuantity) || proof.rewardQuantity <= 0) return null;
  const rate = getExchangeRate(proof.landId as Parameters<typeof getExchangeRate>[0]);
  if (rate.currency !== "coins" || proof.cropsConsumed % rate.cropQuantity !== 0) return null;
  return earning("income", id, "crop-exchange", proof.rewardQuantity);
}
