import { calculateUnroundedFieldBonus, readFieldBonusSources } from "./farmAdditiveFieldBonuses";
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
  warehouse: WorkshopWarehouse, plots: readonly Plot[], firstEntered: number | null | undefined, now: number, additiveHarvest = false,
  friendship?: {growthPercent:number;harvestPercent:number}, additivePlanterGrowth=false,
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
      const sources = readFieldBonusSources(warehouse,land.id,now,bonuses);
      const nextMs = additivePlanterGrowth || friendship
        ? Math.ceil(baseMs*100/(100+growth+(additivePlanterGrowth?sources.planter.growth:0)+(friendship?.growthPercent??0)))
        : applyGrowthSpeed(baseMs, bonuses);
      const recordedMs = plot?.plantedAt != null && plot.growthEndTime != null
        ? Math.max(0, plot.growthEndTime - plot.plantedAt) : null;
      const state = warehouse.harvestSettlementV1;
      const batch = state?.batchByLand?.[land.id];
      const rawCarry = state?.carryByLand?.[land.id] ?? 0;
      const carry = Number.isSafeInteger(rawCarry) && rawCarry > 0 && rawCarry < 100 ? rawCarry : 0;
      const batchMatches = batch && batch.plantedAt === plot?.plantedAt;
      const canEstimateAdditive = additiveHarvest && (plot?.plantedAt == null || batchMatches);
      const exact = canEstimateAdditive ? calculateUnroundedFieldBonus(baseMs, baseYield, {
        formation:{growth:0,harvest},
        planter:{growth:0,harvest:batchMatches ? batch.planterPercent : sources.planter.harvest},
        friends:{growth:0,harvest:batchMatches ? (batch.friendshipPercent??0) : (friendship?.harvestPercent??0)},
      }, {firstFarmEnteredAt:firstEntered ?? 0,harvestedAt:now}).cropUnits : null;
      return {
        id: land.id, name: land.landName, unlocked: Boolean(plot?.unlocked), baseMs, nextMs, recordedMs,
        baseYield, carry, currentYield: exact ? Math.floor((exact.numerator + carry) / exact.denominator) :
          applyNewbieHarvestMultiplier(applyHarvestYield(baseYield, bonuses), firstEntered ?? 0, now),
      };
    }),
  };
}
