import { growthDurationMs, type FarmLandId } from "./canonicalLandData";
import { calculateUnroundedFieldBonus, readFieldBonusSources } from "./farmAdditiveFieldBonuses";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { workshopState, type PotAsset, type WorkshopWarehouse } from "./workshopRuntime";

export type FarmerGrowthSnapshot = Readonly<{
  activeFormation: string | null;
  formations: { id: string; expiresAt: number | null }[];
  pots: PotAsset[];
}>;

export type FarmerGrowthTimeline = Readonly<{
  activeFromMs: number;
  sourceVersion?: number;
  baseline: FarmerGrowthSnapshot;
  events: readonly Readonly<{ atMs: number; snapshot: FarmerGrowthSnapshot }>[];
}>;

export type FarmerGrowthAt = (landId: FarmLandId, plantedAt: number) => number | undefined;
export type FarmerHarvestSourceAt = (landId: FarmLandId, at: number) => ReturnType<typeof readFieldBonusSources> | undefined;

const empty = createEmptyFarmWarehouse();
function withSources(snapshot: FarmerGrowthSnapshot): WorkshopWarehouse {
  return { ...empty, workshop: { ...workshopState(empty), ...snapshot } };
}

/** Binary search an ordered, immutable server history; an unknown period stays legacy. */
export function createFarmerEffectSchedule(timeline: FarmerGrowthTimeline): {growthAt:FarmerGrowthAt;harvestSourceAt?:FarmerHarvestSourceAt} {
  if (!Number.isSafeInteger(timeline.activeFromMs) || timeline.activeFromMs < 1) throw new Error("FARM_INVALID_GROWTH_HISTORY_START");
  let previous = timeline.activeFromMs;
  const events = timeline.events.map(({ atMs, snapshot }) => {
    if (!Number.isSafeInteger(atMs) || atMs < previous) throw new Error("FARM_INVALID_GROWTH_HISTORY_ORDER");
    previous = atMs;
    return { atMs, source: withSources(snapshot) };
  });
  const start = withSources(timeline.baseline);
  const sourceAt: FarmerHarvestSourceAt = (landId, plantedAt) => {
    if (plantedAt < timeline.activeFromMs) return undefined;
    let lo = 0;
    let hi = events.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (events[m].atMs <= plantedAt) lo = m + 1;
      else hi = m;
    }
    const source = lo ? events[lo - 1].source : start;
    return readFieldBonusSources(source,landId,plantedAt);
  };
  const growthAt: FarmerGrowthAt = (landId,plantedAt) => {
    const bonuses=sourceAt(landId,plantedAt);
    if (!bonuses) return undefined;
    const { growthMs } = calculateUnroundedFieldBonus(
      growthDurationMs(landId), 0, bonuses,
    );
    return Math.ceil(growthMs.numerator / growthMs.denominator);
  };
  return {growthAt,...(timeline.sourceVersion === 2 ? {harvestSourceAt:sourceAt} : {})};
}

export function createFarmerGrowthSchedule(timeline:FarmerGrowthTimeline):FarmerGrowthAt {
  return createFarmerEffectSchedule(timeline).growthAt;
}
