import type { FarmLandId } from "./canonicalLandData";
import { formationBonuses } from "./formationEffects";
import { potAbilityForGrade } from "./potAbilityMatrix";
import { POT_GRADES } from "./potRuntime";
import { isNewbieHarvestWindow } from "./timeRuntime";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";

type PercentPair = Readonly<{ growth: number; harvest: number }>;
const percentageSources = ["formation", "planter", "spiritBeast", "friends", "activity"] as const;
type Source = typeof percentageSources[number];
export type FieldBonusPercents = Readonly<Partial<Record<Source, PercentPair>>>;
type ExactRatio = Readonly<{ numerator: number; denominator: number }>;
type HarvestTiming = Readonly<{ firstFarmEnteredAt: number; harvestedAt: number }>;

/** The new farmer receives five extra shares of the original crop, not six shares of every boost. */
export function newbieHarvestBonusPercent(timing: HarvestTiming): 0 | 500 {
  return isNewbieHarvestWindow(timing.firstFarmEnteredAt, timing.harvestedAt) ? 500 : 0;
}


function natural(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("FARM_FIELD_BONUS_UNSAFE_VALUE");
  return value;
}

function percentageOf(ratio: ExactRatio): number {
  return natural(natural((ratio.numerator - ratio.denominator) * 100) / ratio.denominator);
}

/** Reads only verified warehouse-backed sources. Other effects have separate authorities. */
export function readFieldBonusSources(
  warehouse: WorkshopWarehouse, landId: FarmLandId, now: number, formation = formationBonuses(warehouse, now),
): Readonly<Record<"formation" | "planter", PercentPair>> {
  const pots = workshopState(warehouse).pots;
  let growth = 0;
  let harvest = 0;
  const relevantSpecies = landId <= 3 ? [1, 4] as const : [2, 5] as const;
  for (const species of relevantSpecies) {
    const candidates = Array.isArray(pots)
      ? pots.filter(pot => pot?.species === species && pot.displayed === true)
      : [];
    const [pot] = candidates;
    if (candidates.length !== 1 || typeof pot.id !== "string" || !pot.id.trim() ||
        !POT_GRADES.includes(pot.grade)) continue;
    const benefit = potAbilityForGrade(species, pot.grade);
    if (benefit.kind === "growth") growth = benefit.percent;
    if (benefit.kind === "yield") harvest = benefit.percent;
  }
  return {
    formation: { growth: percentageOf(formation.growthSpeed), harvest: percentageOf(formation.harvestYield) },
    planter: { growth, harvest },
  };
}

/** Caller supplies only eligible, authenticated percentages, once per source. */
export function totalFieldBonusPercent(sources: FieldBonusPercents): PercentPair {
  let growth = 0;
  let harvest = 0;
  for (const name of percentageSources) {
    const contribution = Object.hasOwn(sources, name) ? sources[name] : undefined;
    if (contribution === undefined) continue;
    growth = natural(growth + natural(contribution.growth));
    harvest = natural(harvest + natural(contribution.harvest));
  }
  return { growth, harvest };
}

/** Exact pre-rounding math. No mutation, rounding, fixed-quantity talisman, or carry decision. */
export function calculateUnroundedFieldBonus(
  baseMs: number, baseHarvest: number, sources: FieldBonusPercents, harvestTiming?: HarvestTiming,
):
  Readonly<{ growthMs: ExactRatio; cropUnits: ExactRatio }> {
  if (natural(baseMs) === 0) throw new RangeError("FARM_FIELD_BONUS_INVALID_DURATION");
  const total = totalFieldBonusPercent(sources);
  const newbie = harvestTiming ? newbieHarvestBonusPercent(harvestTiming) : 0;
  return {
    growthMs: { numerator: natural(baseMs * 100), denominator: natural(100 + total.growth) },
    cropUnits: { numerator: natural(natural(baseHarvest) * natural(100 + total.harvest + newbie)), denominator: 100 },
  };
}
