// Linlang yield (收成) bonus: the display bonus is granted once on the raw
// harvest quantity of the batch that was sown while the items were placed.
// The rate is stored per land at sow time so a later display change cannot
// retroactively raise or lower an already sown batch.
import type { FarmLandId } from "./canonicalLandData";
import { depositHarvest } from "./warehouseRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";

/** 20% ceiling, expressed in half-percent units. */
export const LINLANG_YIELD_UNITS_MAX = 40;

export type LinlangHarvestBatch = Readonly<{ plantedAt: number; halfPercentUnits: number }>;
type Carry = Readonly<{ hundredths: number; halfHundredth: 0 | 1 }>;
type YieldState = {
  batchByLand?: Partial<Record<FarmLandId, LinlangHarvestBatch>>;
  carryByLand?: Partial<Record<FarmLandId, Carry>>;
};
export type LinlangYieldWarehouse = WorkshopWarehouse & { linlangYieldV1?: YieldState };

const natural = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const validRate = (x: unknown): x is number => natural(x) && x <= LINLANG_YIELD_UNITS_MAX;

export function stampLinlangHarvestBatch(batch: LinlangHarvestBatch): LinlangHarvestBatch {
  if (!natural(batch.plantedAt) || !validRate(batch.halfPercentUnits)) {
    throw new Error("FARM_HARVEST_INVALID_BATCH");
  }
  return { plantedAt: batch.plantedAt, halfPercentUnits: batch.halfPercentUnits };
}

/** No look-up of current display at harvest; absent or stale proof means no new bonus. */
export function readLinlangHarvestBatch(value: unknown, plantedAt: number | null): number {
  if (!natural(plantedAt) || !value || typeof value !== "object") return 0;
  const batch = value as Partial<LinlangHarvestBatch>;
  return batch.plantedAt === plantedAt && validRate(batch.halfPercentUnits)
    ? batch.halfPercentUnits
    : 0;
}

export function settleLinlangHarvestUnits(input: Readonly<{
  /** Live unrounded production after existing bonuses, before including old carry. */
  cropHundredths: number;
  /** Harvested count before any multipliers, including the newbie multiplier. */
  rawQuantity: number;
  /** Keep V1 carryByLand in its original hundredths storage format. */
  carryHundredths: number;
  /** Additional per-land bit outside V1; never reinterpret old carry values. */
  halfHundredth: 0 | 1;
  linlangHalfPercentUnits: number;
}>): { creditedQuantity: number; carryHundredths: number; halfHundredth: 0 | 1 } {
  const { cropHundredths, rawQuantity, carryHundredths, halfHundredth, linlangHalfPercentUnits } = input;
  if (!natural(cropHundredths) || !natural(rawQuantity) ||
      !natural(carryHundredths) || carryHundredths >= 100 ||
      (halfHundredth !== 0 && halfHundredth !== 1) || !validRate(linlangHalfPercentUnits)) {
    throw new Error("FARM_HARVEST_INVALID_CARRY");
  }
  // Convert old units exactly, then add the bonus on raw quantity once. Do not
  // multiply the formation, planter, friend, spirit, newbie or historic carry.
  const total = (BigInt(cropHundredths) + BigInt(carryHundredths)) * 2n
    + BigInt(halfHundredth) + BigInt(rawQuantity) * BigInt(linlangHalfPercentUnits);
  const remainder = total % 200n;
  return {
    creditedQuantity: Number(total / 200n),
    carryHundredths: Number(remainder / 2n),
    halfHundredth: remainder % 2n === 0n ? 0 : 1,
  };
}

export function stampLinlangYieldBatch(
  warehouse: LinlangYieldWarehouse,
  landId: FarmLandId,
  plantedAt: number,
  halfPercentUnits: number,
): LinlangYieldWarehouse {
  const batch = stampLinlangHarvestBatch({ plantedAt, halfPercentUnits });
  const state = warehouse.linlangYieldV1 ?? {};
  return {
    ...warehouse,
    linlangYieldV1: { ...state, batchByLand: { ...state.batchByLand, [landId]: batch } },
  };
}

export function clearLinlangYieldBatch(
  warehouse: LinlangYieldWarehouse,
  landId: FarmLandId,
): LinlangYieldWarehouse {
  const state = warehouse.linlangYieldV1;
  if (!state?.batchByLand?.[landId]) return warehouse;
  const batchByLand = { ...state.batchByLand };
  delete batchByLand[landId];
  return { ...warehouse, linlangYieldV1: { ...state, batchByLand } };
}

export function readLinlangYieldCarry(warehouse: LinlangYieldWarehouse, landId: FarmLandId): Carry {
  const carry = warehouse.linlangYieldV1?.carryByLand?.[landId];
  if (!carry) return { hundredths: 0, halfHundredth: 0 };
  if (!natural(carry.hundredths) || carry.hundredths >= 100 ||
      (carry.halfHundredth !== 0 && carry.halfHundredth !== 1)) {
    throw new Error("FARM_HARVEST_INVALID_CARRY");
  }
  return { hundredths: carry.hundredths, halfHundredth: carry.halfHundredth };
}

/**
 * Credits the yield bonus for the batch planted at `plantedAt`. Deposits only
 * the bonus; the caller keeps its own base harvest settlement untouched.
 */
export function creditLinlangYield(input: Readonly<{
  warehouse: LinlangYieldWarehouse;
  landId: FarmLandId;
  plantedAt: number | null;
  rawQuantity: number;
}>): { warehouse: LinlangYieldWarehouse; creditedQuantity: number } {
  const { warehouse, landId, plantedAt, rawQuantity } = input;
  const units = readLinlangHarvestBatch(warehouse.linlangYieldV1?.batchByLand?.[landId], plantedAt);
  if (units === 0) return { warehouse: clearLinlangYieldBatch(warehouse, landId), creditedQuantity: 0 };
  if (!natural(rawQuantity)) throw new Error("FARM_HARVEST_INVALID_CARRY");
  const carry = readLinlangYieldCarry(warehouse, landId);
  const settled = settleLinlangHarvestUnits({
    cropHundredths: 0,
    rawQuantity,
    carryHundredths: carry.hundredths,
    halfHundredth: carry.halfHundredth,
    linlangHalfPercentUnits: units,
  });
  const state = warehouse.linlangYieldV1 ?? {};
  const cleared = clearLinlangYieldBatch(warehouse, landId);
  const next: LinlangYieldWarehouse = {
    ...cleared,
    linlangYieldV1: {
      ...state,
      batchByLand: cleared.linlangYieldV1?.batchByLand ?? {},
      carryByLand: {
        ...state.carryByLand,
        [landId]: { hundredths: settled.carryHundredths, halfHundredth: settled.halfHundredth },
      },
    },
  };
  return {
    warehouse: settled.creditedQuantity > 0
      ? (depositHarvest(next, landId, settled.creditedQuantity) as LinlangYieldWarehouse)
      : next,
    creditedQuantity: settled.creditedQuantity,
  };
}
