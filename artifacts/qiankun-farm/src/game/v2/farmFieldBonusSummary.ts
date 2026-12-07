import { FARM_V2_LANDS, growthDurationMs } from "./canonicalLandData";
import { getFormationDefinition } from "./formationCatalog";
import { formationBonuses, applyGrowthSpeed, applyHarvestYield } from "./formationEffects";
import { applyNewbieHarvestMultiplier, isNewbieHarvestWindow } from "./timeRuntime";
import { BASE_FRIEND_CAPACITY } from "./potDisplayRuntime";
import { workshopPublicState, type WorkshopWarehouse } from "./workshopRuntime";
import type { Plot } from "../types";

const percent = ({numerator, denominator}: {numerator:number;denominator:number}) =>
  Math.round(100 * (numerator - denominator) / denominator);

export function farmFieldBonusSummary(
  warehouse: WorkshopWarehouse, plots: readonly Plot[], firstEntered: number | null | undefined, now: number,
) {
  const bonuses = formationBonuses(warehouse, now);
  const { state, lingyun, friendCapacity } = workshopPublicState(warehouse);
  const formation = getFormationDefinition(state.activeFormation);
  const activeFormation = formation && state.formations?.some(
    entry => entry.id === formation.id && (entry.expiresAt === null || entry.expiresAt > now),
  ) ? formation.name : null;
  const growth = percent(bonuses.growthSpeed);
  const harvest = percent(bonuses.harvestYield);
  const coin = percent(bonuses.coinReward);
  const newbie = isNewbieHarvestWindow(firstEntered ?? 0, now);
  return {
    activeFormation, growth, harvest, coin, newbie, lingyun,
    extraFriends: friendCapacity - BASE_FRIEND_CAPACITY,
    rows: FARM_V2_LANDS.map(land => {
      const plot = plots.find(item => item.id + 1 === land.id);
      const baseMs = growthDurationMs(land.id);
      const baseYield = land.capacity;
      const nextMs = applyGrowthSpeed(baseMs, bonuses);
      const recordedMs = plot?.plantedAt != null && plot.growthEndTime != null
        ? Math.max(0, plot.growthEndTime - plot.plantedAt) : null;
      return {
        id: land.id, name: land.landName, unlocked: Boolean(plot?.unlocked), baseMs, nextMs, recordedMs,
        baseYield, currentYield: applyNewbieHarvestMultiplier(applyHarvestYield(baseYield, bonuses), firstEntered ?? 0, now),
      };
    }),
  };
}
