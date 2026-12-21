import type {FarmLandId} from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import {isFarmHarvestBatchStamped} from "./farm-v2-harvest-carry-policy";

type Candidate = {landId:FarmLandId; plantedAt:number|null};
type StampWarehouse = Parameters<typeof isFarmHarvestBatchStamped>[0];

// Unmounted guard: caller supplies eligible rows and pre-settlement state
// under the original locks. Missing authentic history never permits writes.
export async function requireFarmerHarvestHistory0051<H extends {epoch:number}>(input: {
  now:number; userId:string; candidates:readonly Candidate[]; previousWarehouse:StampWarehouse;
}, deps: {
  readEnrollment(now:number): Promise<number|undefined>;
  readHistory(userId:string,since:number,until:number): Promise<H|undefined>;
}) {
  const enrollment = input.candidates.length ? await deps.readEnrollment(input.now) : undefined;
  const earned = input.candidates.some(land =>
    isFarmHarvestBatchStamped(input.previousWarehouse,land.landId,land.plantedAt));
  const oldest = input.candidates.reduce((at,land)=>Math.min(at,land.plantedAt ?? input.now),input.now);
  const history = enrollment !== undefined || earned ? await deps.readHistory(input.userId,oldest,input.now) : undefined;
  if ((enrollment !== undefined || earned) && (!history || enrollment !== undefined && history.epoch !== enrollment))
    throw new Error("FARM_FARMER_HARVEST_SNAPSHOT_MISSING");
  return {history, stampNewHarvestBatches:enrollment !== undefined};
}

export function farmerActivityWithin0051Window(now:number, occurredAt:number):boolean {
  return occurredAt > now - 24 * 36e5 && occurredAt <= now;
}
