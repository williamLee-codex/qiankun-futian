import type { FarmerActivity, FarmerState } from "./farmerRuntime";
import { settleFarmerLand } from "./farmerRuntime";
import type { FarmLandEntity } from "./landRuntime";
import type { FarmWarehouse } from "./warehouseRuntime";
import { depositHarvest } from "./warehouseRuntime";
import { applyNewbieHarvestMultiplier } from "./timeRuntime";
import { applyHarvestYield, formationBonuses } from "./formationEffects";
import { FARM_V2_LANDS, growthDurationMs } from "./canonicalLandData";
import { calculateUnroundedFieldBonus } from "./farmAdditiveFieldBonuses";
import { creditFarmHarvestCarry, forgetFarmHarvestBatch, stampFarmHarvestBatch, type HarvestCarry } from "./farmHarvestCarry";
import type { FarmerSpiritHarvestAt } from "./farmerSpiritSchedule";
import type { FarmerGrowthAt, FarmerHarvestSourceAt } from "./farmerGrowthSchedule";

export function executeFarmerLandTransaction(input: {
  farmer: FarmerState;
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  firstFarmEnteredAt: number;
  now: number;
  growthAt?: FarmerGrowthAt;
  onActivity?: (event: FarmerActivity) => void;
  harvestCutoverMs?: number;
  harvestSourceAt?: FarmerHarvestSourceAt;
  spiritHarvestAt?: FarmerSpiritHarvestAt;
  friendshipPercentNow?: number;
}): {
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  rawHarvestedQuantity: number;
  creditedHarvestQuantity: number;
  completedCycles: number;
  harvestCarry?: HarvestCarry;
} {
  const landId = input.land.landId;
  const bonuses = formationBonuses(input.warehouse, input.now);
  let creditedHarvestQuantity = 0;
  let additiveWarehouse = input.warehouse;
  let additiveCreditedQuantity = 0;
  let carryReceipt: HarvestCarry | undefined;
  const growthAt = input.growthAt;
  const harvestCutoverMs = input.harvestCutoverMs;
  const sourceAt = input.harvestSourceAt;
  const hasAdditiveHistory = harvestCutoverMs !== undefined && !!sourceAt;
  const friendshipAt = (plantedAt:number) =>
    hasAdditiveHistory && growthAt && plantedAt===input.now ? input.friendshipPercentNow : undefined;
  const settlement = settleFarmerLand({
    farmer: input.farmer,
    land: input.land,
    seedsAvailable: input.warehouse.seeds[landId],
    now: input.now,
    onActivity: input.onActivity,
    durationAt: growthAt ? plantedAt => {
      const friend = friendshipAt(plantedAt);
      const source = friend===undefined ? undefined : sourceAt?.(landId,plantedAt);
      if(!source || friend===undefined) return growthAt(landId,plantedAt);
      const duration=calculateUnroundedFieldBonus(growthDurationMs(landId),0,{
        ...source,friends:{growth:friend,harvest:friend},
      }).growthMs;
      return Math.ceil(duration.numerator/duration.denominator);
    } : undefined,
    onHarvest: growthAt || hasAdditiveHistory ? (quantity, maturedAt, plantedAt) => {
      const land = {...input.land,plantedAt};
      if (hasAdditiveHistory && plantedAt >= harvestCutoverMs!) {
        const sources = sourceAt(landId,plantedAt);
        const matureSources = sourceAt(landId,maturedAt);
        if (sources && matureSources) {
          if (additiveWarehouse.harvestSettlementV1?.batchByLand?.[landId]?.plantedAt !== plantedAt)
            additiveWarehouse = stampFarmHarvestBatch(additiveWarehouse,land,sources.planter.harvest);
          const harvest = creditFarmHarvestCarry({
            warehouse:additiveWarehouse,land,rawQuantity:quantity,
            firstFarmEnteredAt:input.firstFarmEnteredAt,harvestedAt:maturedAt,
            formationPercentAtHarvest:matureSources.formation.harvest,
            spiritHarvestPercent:input.spiritHarvestAt?.(landId,maturedAt),
          });
          if (!harvest) throw new Error("FARM_FARMER_HARVEST_SNAPSHOT_MISSING");
          additiveWarehouse = harvest.warehouse;
          additiveCreditedQuantity += harvest.creditedQuantity;
          creditedHarvestQuantity += harvest.creditedQuantity;
          carryReceipt = carryReceipt ? {
            ...harvest.harvestCarry,carryIn:carryReceipt.carryIn,
            cropHundredths:carryReceipt.cropHundredths+harvest.harvestCarry.cropHundredths,
            creditedQuantity:additiveCreditedQuantity,
          } : harvest.harvestCarry;
          return;
        }
      }
      creditedHarvestQuantity += applyNewbieHarvestMultiplier(
        applyHarvestYield(quantity, bonuses), input.firstFarmEnteredAt, maturedAt,
      );
    } : undefined,
  });
  if (settlement.land.plantedAt !== input.land.plantedAt) {
    additiveWarehouse = forgetFarmHarvestBatch(additiveWarehouse,input.land);
    if (hasAdditiveHistory && settlement.land.plantedAt !== null && settlement.land.plantedAt >= harvestCutoverMs!) {
      const sources = sourceAt(landId,settlement.land.plantedAt);
      if (sources) additiveWarehouse=stampFarmHarvestBatch(additiveWarehouse,settlement.land,sources.planter.harvest,
        friendshipAt(settlement.land.plantedAt));
    }
  }

  // The disabled / unmigrated case keeps the exact pre-release path.
  if (!growthAt && !hasAdditiveHistory && settlement.completedCycles > 0 && input.land.maturesAt !== null) {
    const growthMs =
      FARM_V2_LANDS.find((x) => x.id === landId)!.growthHours * 3600000;
    const capacity = FARM_V2_LANDS.find((x) => x.id === landId)!.capacity;
    creditedHarvestQuantity = applyNewbieHarvestMultiplier(
      applyHarvestYield(input.land.plantedQuantity, bonuses),
      input.firstFarmEnteredAt,
      input.land.maturesAt,
    );
    const later = settlement.completedCycles - 1;
    const end = input.firstFarmEnteredAt + 7 * 24 * 3600000;
    const blessed = Math.max(
      0,
      Math.min(later, Math.ceil((end - input.land.maturesAt) / growthMs) - 1),
    );
    creditedHarvestQuantity +=
      applyHarvestYield(capacity, bonuses) * (blessed * 6 + later - blessed);
  }

  return {
    land: settlement.land,
    warehouse: {
      ...depositHarvest(additiveWarehouse, landId, creditedHarvestQuantity-additiveCreditedQuantity),
      seeds: {
        ...input.warehouse.seeds,
        [landId]: settlement.seedsRemaining,
      },
    },
    rawHarvestedQuantity: settlement.harvestedQuantity,
    creditedHarvestQuantity,
    completedCycles: settlement.completedCycles,
    ...(carryReceipt ? {harvestCarry:carryReceipt} : {}),
  };
}
