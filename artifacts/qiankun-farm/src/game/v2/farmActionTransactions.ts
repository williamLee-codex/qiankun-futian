import { forgetFarmHarvestBatch, stampFarmHarvestBatch } from './farmHarvestCarry';
import type { FarmLandEntity } from './landRuntime';
import { plantFullBatch, settleLandMaturity, harvestMatureLand } from './landRuntime';
import type { FarmWarehouse } from './warehouseRuntime';
import { settleHarvestToWarehouse } from './harvestSettlement';
import type { MissionState } from './missionRuntime';
import { recordMissionEvent } from './missionRuntime';
import { formationBonuses, type FormationBonuses } from './formationEffects';
import { creditLinlangYield, type LinlangYieldWarehouse } from './linlangYieldBonus';

export interface FarmActionState {
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  missions: MissionState;
}

export function executeSowTransaction(input: {
  state: FarmActionState;
  now: number;
  /** Server-verified additive rate for a newly sown batch. */
  growthSpeed?: FormationBonuses['growthSpeed'];
  additiveHarvest?: boolean;
  waiveSeedDebit?: (landId: FarmLandEntity['landId'], plantedAt:number) => boolean;
}): FarmActionState {
  const availableSeeds = input.state.warehouse.seeds[input.state.land.landId];
  const planted = plantFullBatch({
    land: input.state.land,
    availableSeeds,
    now: input.now,
    bonuses: input.growthSpeed
      ? { ...formationBonuses(input.state.warehouse, input.now), growthSpeed: input.growthSpeed }
      : formationBonuses(input.state.warehouse, input.now),
  });

  const landId=input.state.land.landId;
  const seedDebit=input.waiveSeedDebit?.(landId,input.now) ? 0 : planted.consumedSeeds;
  const warehouse=input.additiveHarvest === true ? stampFarmHarvestBatch(input.state.warehouse,planted.land)
    : input.additiveHarvest === false ? forgetFarmHarvestBatch(input.state.warehouse,planted.land) : input.state.warehouse;

  return {
    land: planted.land,
    warehouse: {
      ...warehouse,
      seeds: {
        ...warehouse.seeds,
        [landId]: availableSeeds - seedDebit,
      },
    },
    missions: recordMissionEvent(input.state.missions, 'SOW', input.now),
  };
}

export function executeOwnerHarvestTransaction(input: {
  state: FarmActionState;
  firstFarmEnteredAt: number;
  now: number;
}): FarmActionState & { creditedQuantity: number } {
  const matureLand = settleLandMaturity(input.state.land, input.now);
  const harvested = harvestMatureLand(matureLand);
  const settled = settleHarvestToWarehouse({
    warehouse: input.state.warehouse,
    landId: matureLand.landId,
    baseHarvestQuantity: harvested.harvestedQuantity,
    firstFarmEnteredAt: input.firstFarmEnteredAt,
    harvestedAt: input.now,
    bonuses: formationBonuses(input.state.warehouse, input.now),
  });

  // Same Linlang yield settlement as the released owner path: one credit on
  // the raw quantity of the batch that was sown, no re-read of the display.
  const linlang = creditLinlangYield({
    warehouse: settled.warehouse as LinlangYieldWarehouse,
    landId: matureLand.landId,
    plantedAt: matureLand.plantedAt,
    rawQuantity: harvested.harvestedQuantity,
  });

  return {
    land: harvested.land,
    warehouse: linlang.warehouse,
    missions: recordMissionEvent(input.state.missions, 'HARVEST', input.now),
    creditedQuantity: settled.creditedQuantity + linlang.creditedQuantity,
  };
}
