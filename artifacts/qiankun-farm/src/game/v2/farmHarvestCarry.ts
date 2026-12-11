import type { FarmLandId } from "./canonicalLandData";
import { calculateUnroundedFieldBonus, readFieldBonusSources } from "./farmAdditiveFieldBonuses";
import type { FarmLandEntity } from "./landRuntime";
import { depositHarvest, type FarmWarehouse } from "./warehouseRuntime";

type Batch = Readonly<{ plantedAt: number; planterPercent: number; friendshipPercent?: number }>;
export type FarmHarvestSettlementV1 = Readonly<{
  batchByLand: Partial<Record<FarmLandId, Batch>>;
  carryByLand: Partial<Record<FarmLandId, number>>;
}>;
export type HarvestCarry = Readonly<{
  landId: FarmLandId;
  /** Formula amount before adding the previous fractions and rounding to integer inventory. */
  cropHundredths: number;
  carryIn: number;
  carryOut: number;
  creditedQuantity: number;
}>;

const supportedPlanterBonuses = [0, 1, 3, 6, 10, 15, 25];
const validFriendBonus = (value: number | undefined) => value === undefined ||
  (Number.isSafeInteger(value) && value >= 0 && value <= Math.floor(2147483647/5));
const emptySettlement: FarmHarvestSettlementV1 = {batchByLand:{},carryByLand:{}};

export function stampFarmHarvestBatch(
  warehouse: FarmWarehouse, land: FarmLandEntity, harvestedPlanterPercent?: number, friendshipPercent?: number,
): FarmWarehouse {
  if (land.plantedAt === null || !Number.isSafeInteger(land.plantedAt) || land.plantedAt < 0)
    throw new Error("FARM_HARVEST_INVALID_BATCH");
  const state = warehouse.harvestSettlementV1 ?? emptySettlement;
  const planterPercent = harvestedPlanterPercent ?? readFieldBonusSources(warehouse, land.landId, land.plantedAt).planter.harvest;
  if (!supportedPlanterBonuses.includes(planterPercent) || !validFriendBonus(friendshipPercent))
    throw new Error("FARM_HARVEST_INVALID_BATCH");
  return {...warehouse,harvestSettlementV1:{...state,batchByLand:{
    ...state.batchByLand,[land.landId]:{plantedAt:land.plantedAt,planterPercent,
      ...(friendshipPercent === undefined ? {} : {friendshipPercent})},
  }}};
}

export function readFarmHarvestCarry(warehouse: FarmWarehouse, landId: FarmLandId): number {
  const value = warehouse.harvestSettlementV1?.carryByLand?.[landId] ?? 0;
  if (!Number.isSafeInteger(value) || value < 0 || value > 99) throw new Error("FARM_HARVEST_INVALID_CARRY");
  return value;
}

export function forgetFarmHarvestBatch(warehouse: FarmWarehouse, land: FarmLandEntity): FarmWarehouse {
  const state = warehouse.harvestSettlementV1;
  if (!state?.batchByLand[land.landId]) return warehouse;
  const batchByLand = {...state.batchByLand};
  delete batchByLand[land.landId];
  return {...warehouse,harvestSettlementV1:{...state,batchByLand}};
}

/** Only settle a matching server-created batch. Pre-change plants keep the old settlement. */
export function creditFarmHarvestCarry(input: {
  warehouse: FarmWarehouse;
  land: FarmLandEntity;
  rawQuantity: number;
  firstFarmEnteredAt: number | null;
  harvestedAt: number;
  /** Server-normalized historic source, used only by offline Farmer settlement. */
  formationPercentAtHarvest?: number;
  spiritHarvestPercent?: 0|10|15;
}): {warehouse:FarmWarehouse;harvestCarry:HarvestCarry;creditedQuantity:number} | null {
  const {warehouse,land,rawQuantity,firstFarmEnteredAt,harvestedAt} = input;
  const state = warehouse.harvestSettlementV1;
  const batch = state?.batchByLand?.[land.landId];
  if (!state || !batch || batch.plantedAt !== land.plantedAt) return null;
  if (!supportedPlanterBonuses.includes(batch.planterPercent) || !validFriendBonus(batch.friendshipPercent) || !Number.isSafeInteger(harvestedAt) ||
      batch.plantedAt > harvestedAt) throw new Error("FARM_HARVEST_INVALID_BATCH");
  const { formation } = readFieldBonusSources(warehouse, land.landId, harvestedAt);
  const exact = calculateUnroundedFieldBonus(1, rawQuantity, {
    formation: {growth:0,harvest:input.formationPercentAtHarvest ?? formation.harvest},
    planter: {growth:0,harvest:batch.planterPercent},
    friends: {growth:0,harvest:batch.friendshipPercent ?? 0},
    spiritBeast:{growth:0,harvest:input.spiritHarvestPercent??0},
  }, {firstFarmEnteredAt:firstFarmEnteredAt ?? 0,harvestedAt});
  const carryIn = readFarmHarvestCarry(warehouse,land.landId);
  const total = exact.cropUnits.numerator + carryIn;
  if (!Number.isSafeInteger(total)) throw new Error("FARM_HARVEST_INVALID_CARRY");
  const creditedQuantity = Math.floor(total / 100);
  const carryOut = total % 100;
  const cleared = forgetFarmHarvestBatch(warehouse,land);
  return {
    warehouse: depositHarvest({...cleared,harvestSettlementV1:{
      ...cleared.harvestSettlementV1!,carryByLand:{...state.carryByLand,[land.landId]:carryOut},
    }},land.landId,creditedQuantity),
    creditedQuantity,
    harvestCarry:{landId:land.landId,cropHundredths:exact.cropUnits.numerator,carryIn,carryOut,creditedQuantity},
  };
}
