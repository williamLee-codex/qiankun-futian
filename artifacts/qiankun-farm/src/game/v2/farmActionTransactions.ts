import type { FarmLandEntity } from './landRuntime';
import { plantFullBatch, settleLandMaturity, harvestMatureLand } from './landRuntime';
import type { FarmWarehouse } from './warehouseRuntime';
import { creditFarmHarvestCarry, forgetFarmHarvestBatch, stampFarmHarvestBatch, type HarvestCarry } from "./farmHarvestCarry";
import { settleHarvestToWarehouse } from './harvestSettlement';
import type { MissionState } from './missionRuntime';
import { recordMissionEvent } from './missionRuntime';
import { formationBonuses } from './formationEffects';
import { readFieldBonusSources, totalFieldBonusPercent } from './farmAdditiveFieldBonuses';

export interface FarmActionState {
  land: FarmLandEntity;
  warehouse: FarmWarehouse;
  missions: MissionState;
}

export function executeSowTransaction(input: {
  state: FarmActionState;
  now: number;
  /** Server-selected only. Applies when creating a new batch, never to an existing timestamp. */
  additivePlanterGrowth?: boolean;
  additiveHarvest?: boolean;
}): FarmActionState {
  const { land, warehouse } = input.state;
  const availableSeeds = warehouse.seeds[land.landId];
  const bonuses = formationBonuses(warehouse, input.now);
  // Preserve the already-approved millisecond ceiling inside plantFullBatch.
  // Sum only the speed percentages here; this never changes any harvest ratio.
  const growth = input.additivePlanterGrowth === true
    ? totalFieldBonusPercent(readFieldBonusSources(warehouse, land.landId, input.now, bonuses)).growth
    : null;
  const planted = plantFullBatch({
    land: input.state.land,
    availableSeeds,
    now: input.now,
    bonuses: growth === null ? bonuses : { ...bonuses, growthSpeed: { numerator: 100 + growth, denominator: 100 } },
  });

  const sownWarehouse = input.additiveHarvest
    ? stampFarmHarvestBatch(warehouse, planted.land)
    : forgetFarmHarvestBatch(warehouse, planted.land);
  return {
    land: planted.land,
    warehouse: {
      ...sownWarehouse,
      seeds: {
        ...sownWarehouse.seeds,
        [input.state.land.landId]: availableSeeds - planted.consumedSeeds,
      },
    },
    missions: recordMissionEvent(input.state.missions, 'SOW', input.now),
  };
}

export function executeOwnerHarvestTransaction(input: {
  state: FarmActionState;
  firstFarmEnteredAt: number;
  now: number;
  additiveHarvest?: boolean;
}): FarmActionState & { creditedQuantity: number; harvestCarry?: HarvestCarry } {
  const matureLand = settleLandMaturity(input.state.land, input.now);
  const harvested = harvestMatureLand(matureLand);
  const additive = input.additiveHarvest ? creditFarmHarvestCarry({
    warehouse: input.state.warehouse,
    land: matureLand,
    rawQuantity: harvested.harvestedQuantity,
    firstFarmEnteredAt: input.firstFarmEnteredAt,
    harvestedAt: input.now,
  }) : null;
  const settled = additive ?? settleHarvestToWarehouse({
    warehouse: forgetFarmHarvestBatch(input.state.warehouse, matureLand),
    landId: matureLand.landId,
    baseHarvestQuantity: harvested.harvestedQuantity,
    firstFarmEnteredAt: input.firstFarmEnteredAt,
    harvestedAt: input.now,
    bonuses: formationBonuses(input.state.warehouse, input.now),
  });

  return {
    land: harvested.land,
    warehouse: settled.warehouse,
    missions: recordMissionEvent(input.state.missions, 'HARVEST', input.now),
    creditedQuantity: settled.creditedQuantity,
    ...(additive ? {harvestCarry:additive.harvestCarry} : {}),
  };
}
