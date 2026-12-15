// Adapter for the live V1 carry contract. Do not mount on the older integer-only
// candidate harvest route: it would bypass the live batch, farmer and carry rules.
const natural = (x: unknown): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const validRate = (x: unknown): x is number => natural(x) && x <= 40;

export type LinlangHarvestBatch = Readonly<{plantedAt: number; halfPercentUnits: number}>;

/** Called at sow time while the warehouse is locked, after display verification. */
export function stampLinlangHarvestBatch(batch: LinlangHarvestBatch): LinlangHarvestBatch {
  if (!natural(batch.plantedAt) || !validRate(batch.halfPercentUnits)) {
    throw new Error("FARM_HARVEST_INVALID_BATCH");
  }
  return {plantedAt: batch.plantedAt, halfPercentUnits: batch.halfPercentUnits};
}

/** No look-up of current display at harvest; absent or stale proof means no new bonus. */
export function readLinlangHarvestBatch(value: unknown, plantedAt: number | null): number {
  if (!natural(plantedAt) || !value || typeof value !== "object") return 0;
  const batch = value as Partial<LinlangHarvestBatch>;
  return batch.plantedAt === plantedAt && validRate(batch.halfPercentUnits)
    ? batch.halfPercentUnits : 0;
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
}>): {creditedQuantity: number; carryHundredths: number; halfHundredth: 0 | 1} {
  const {cropHundredths, rawQuantity, carryHundredths, halfHundredth, linlangHalfPercentUnits} = input;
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
