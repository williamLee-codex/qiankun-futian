import type { FarmerState } from "./farmerRuntime";
import { settleFarmerLand } from "./farmerRuntime";
import type { FarmLandEntity } from "./landRuntime";
import type { FarmWarehouse } from "./warehouseRuntime";
import type { MissionState } from "./missionRuntime";
import { recordMissionEvent } from "./missionRuntime";
import { depositHarvest } from "./warehouseRuntime";
import { applyNewbieHarvestMultiplier } from "./timeRuntime";
import { applyHarvestYield, formationBonuses } from "./formationEffects";
import { FARM_V2_LANDS } from "./canonicalLandData";

export function executeFarmerLandTransaction(input: {
  farmer: FarmerState;
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  firstFarmEnteredAt: number;
  now: number;
  missions?: MissionState;
}): {
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  rawHarvestedQuantity: number;
  creditedHarvestQuantity: number;
  completedCycles: number;
  missions?: MissionState;
} {
  const landId = input.land.landId;
  const settlement = settleFarmerLand({
    farmer: input.farmer,
    land: input.land,
    seedsAvailable: input.warehouse.seeds[landId],
    now: input.now,
  });

  // FORMATION-EFFECT-001: the yield bonus is settled once, on the base batch,
  // before the newbie blessing — the same order as the manual harvest path.
  const bonuses = formationBonuses(input.warehouse, input.now);
  // FARMER-NEWBIE-001: apply blessing at each original harvest timestamp.
  let creditedHarvestQuantity = 0;
  if (settlement.completedCycles > 0 && input.land.maturesAt !== null) {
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
      ...depositHarvest(input.warehouse, landId, creditedHarvestQuantity),
      seeds: {
        ...input.warehouse.seeds,
        [landId]: settlement.seedsRemaining,
      },
    },
    rawHarvestedQuantity: settlement.harvestedQuantity,
    creditedHarvestQuantity,
    completedCycles: settlement.completedCycles,
    // The farmer replants and harvests exactly like the manual path, so the
    // daily and weekly task counters must count those cycles too.
    missions: farmerMissionEvents(input.missions, settlement.completedCycles, input.now),
  };
}

function farmerMissionEvents(
  missions: MissionState | undefined,
  completedCycles: number,
  now: number,
): MissionState | undefined {
  if (!missions) return undefined;
  let next = missions;
  for (let cycle = 0; cycle < completedCycles; cycle += 1) {
    next = recordMissionEvent(next, "SOW", now);
    next = recordMissionEvent(next, "HARVEST", now);
  }
  return next;
}
