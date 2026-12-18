import { harvestRankEvent } from "./farm-v2-rank-earnings";

type Earnings = ReturnType<typeof harvestRankEvent>;
const evidence = Symbol("farm-v2 rank receipt");
const privateKey = "_farmRankEarningsV1";
const cultivationEvidence = Symbol("farm-v2 cultivation receipt");
const cultivationKey = "_farmCultivationRankV1";
const collectionEvidence = Symbol("farm-v2 collection receipt");
const collectionKey = "_farmCollectionRankV1";
type Draft = { [evidence]?: NonNullable<Earnings>[]; [cultivationEvidence]?: unknown; [collectionEvidence]?: unknown };
export function attachCollectionReceipt<T>(result: T, proof: unknown) {
  if (proof) Object.defineProperty(result, collectionEvidence, { value: proof, enumerable: false });
  return result;
}
export function tagFarmCultivationReceipt<T>(result: T, proof: unknown) {
  Object.defineProperty(result, cultivationEvidence, { value: proof, enumerable: false });
  return result;
}
export function farmRankCaptureEnabled() {
  return process.env.FARM_V2_RANK_EARNINGS_CAPTURE === "1";
}
function allowedRankCaptureMember(memberId: string) {
  const actor = process.env.FARM_V2_RANK_EARNINGS_TEST_ACTOR;
  if (actor === undefined) return process.env.FARM_V2_RANK_EARNINGS_TEST_ONLY !== "1";
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(actor) && actor === memberId;
}
export function attachRankEarnings<T>(result: T, earnings: readonly Earnings[]) {
  if (!farmRankCaptureEnabled()) return result;
  const present = earnings.filter((e) => e !== null && allowedRankCaptureMember(e.memberId));
  if (present.length !== 0) Object.defineProperty(result, evidence, { value: present, enumerable: false });
  return result;
}
export async function writeFarmReceipt<T>(result: T, acquireOrderingFence: () => Promise<unknown>) {
  const draft = result as Draft | null | undefined;
  const payload = draft?.[evidence], cultivation = draft?.[cultivationEvidence], collection = draft?.[collectionEvidence];
  const hasEarnings = Array.isArray(payload) && payload.length > 0;
  if (!hasEarnings && !cultivation && !collection) return result;
  await acquireOrderingFence();
  return { ...result, ...hasEarnings ? { [privateKey]: payload } : {}, ...cultivation ? { [cultivationKey]: cultivation } : {}, ...collection ? { [collectionKey]: collection } : {} };
}
export function readPublicFarmReceipt<T>(receipt: T): T {
  if (receipt === null || typeof receipt !== "object" || !Object.hasOwn(receipt, privateKey) && !Object.hasOwn(receipt, cultivationKey) && !Object.hasOwn(receipt, collectionKey)) return receipt;
  const copy = { ...receipt } as T & Record<string, unknown>;
  delete copy[privateKey];
  delete copy[cultivationKey];
  delete copy[collectionKey];
  return copy;
}
export function settledHarvestRank(memberId: string, requestId: string, occurredAt: number, part: string, landId: number, creditedQuantity: number, newcomerExtraQuantity?: number) {
  return farmRankCaptureEnabled() && allowedRankCaptureMember(memberId) ? harvestRankEvent(
    { memberId, requestId, occurredAt, completed: true },
    { landId, creditedQuantity, newcomerExtraQuantity },
    part
  ) : null;
}
