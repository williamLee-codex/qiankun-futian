import type { FarmLandId } from "./canonicalLandData";
import { newbieHarvestBonusPercent, readFieldBonusSources } from "./farmAdditiveFieldBonuses";
import type { WorkshopWarehouse } from "./workshopRuntime";

/** Persist for this owner/land/batch at sow, never rebuild from the crop icon or current displayed pots. */
export type PlanterYieldSnapshot = Readonly<{
  landId: FarmLandId;
  plantedAt: number;
  planterPercent: number;
  formationAtSowPercent: number;
}>;

function natural(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("FARM_PLANTER_YIELD_INVALID_STATE");
  return value;
}

export function capturePlanterYieldAtSow(input: {
  warehouse: WorkshopWarehouse;
  landId: FarmLandId;
  plantedAt: number;
}): PlanterYieldSnapshot | null {
  const { landId, plantedAt } = input;
  natural(plantedAt);
  const { planter, formation } = readFieldBonusSources(input.warehouse, landId, plantedAt);
  return planter.harvest ? {
    landId, plantedAt, planterPercent: planter.harvest, formationAtSowPercent: formation.harvest,
  } : null;
}

type PlanterHarvestQuote =
  | { kind: "legacy-batch" }
  | { kind: "mixed-rules-unresolved" }
  | { kind: "planter-only"; credit: number; remainderHundredths: number };

/**
 * Candidate kernel only; not called by any live mutation. Does not decide mixed
 * rounding, send rewards, advance a batch, or credit the fixed double charm.
 * A future enabled transaction must save the carry and consume the matching
 * owner/land/batch under the same locks/idempotency receipt as the inventory credit.
 */
export function quotePlanterOnlyHarvest(input: {
  snapshot: PlanterYieldSnapshot | null;
  landId: FarmLandId;
  plantedAt: number;
  firstFarmEnteredAt: number;
  harvestedAt: number;
  /** Use remaining eligible plants, not capacity; borrowing changes this quantity. */
  rawQuantity: number;
  /** Persisted per owner and land, not per displayed pot. */
  remainderHundredths: number;
  settlementFormationYieldPercent: number;
  otherYieldEffectsActive: boolean;
}): PlanterHarvestQuote {
  const { snapshot, landId, plantedAt } = input;
  if (!snapshot || snapshot.landId !== landId || snapshot.plantedAt !== plantedAt) {
    return { kind: "legacy-batch" };
  }

  const raw = natural(input.rawQuantity);
  const carry = natural(input.remainderHundredths);
  const percent = natural(snapshot.planterPercent);
  const formationAtSow = natural(snapshot.formationAtSowPercent);
  const formationAtSettlement = natural(input.settlementFormationYieldPercent);
  if (carry >= 100 || ![1, 3, 6, 10, 15, 25].includes(percent) ||
      natural(input.harvestedAt) < natural(plantedAt)) {
    throw new RangeError("FARM_PLANTER_YIELD_INVALID_STATE");
  }
  if (formationAtSow || formationAtSettlement || input.otherYieldEffectsActive) {
    return { kind: "mixed-rules-unresolved" };
  }

  // Only the existing standalone planter carry is modeled here; mixed settlement stays blocked.
  const newbieBonus = newbieHarvestBonusPercent(input);
  const scaled = BigInt(raw) * BigInt(100 + percent + newbieBonus) + BigInt(carry);
  const credit = scaled / 100n;
  if (credit > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("FARM_PLANTER_YIELD_UNSAFE_QUANTITY");
  return { kind: "planter-only", credit: Number(credit), remainderHundredths: Number(scaled % 100n) };
}
