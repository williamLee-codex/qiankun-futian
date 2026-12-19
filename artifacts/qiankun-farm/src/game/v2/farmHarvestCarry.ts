import { FARM_V2_LANDS, growthDurationMs, type FarmLandId } from "./canonicalLandData";
import { calculateUnroundedFieldBonus, readFieldBonusSources, totalFieldBonusPercent } from "./farmAdditiveFieldBonuses";
import { depositHarvest } from "./warehouseRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";

type HarvestLand = Readonly<{landId:FarmLandId;plantedAt:number|null}>;
type BatchStamp = Readonly<{plantedAt:number;planterPercent:number;friendshipPercent?:number}>;
type Settlement = Readonly<{batchByLand:Partial<Record<FarmLandId,BatchStamp>>;carryByLand:Partial<Record<FarmLandId,number>>}>;
type CarryWarehouse = WorkshopWarehouse & {harvestSettlementV1?:Settlement};
type Receipt = Readonly<{landId:FarmLandId;cropHundredths:number;carryIn:number;carryOut:number;creditedQuantity:number}>;
const supportedPlanter=[0,1,3,6,10,15,25] as const;
const validPlanter=(n:number)=>supportedPlanter.some(r=>r===n);
const validFriend=(value:number|undefined)=>value===undefined||Number.isSafeInteger(value)&&value>=0&&value<=Math.floor(2147483647/5);
const emptySettlement:Settlement={batchByLand:{},carryByLand:{}};

// Pure reconstruction of the 0051 V1 state. Call under the existing owner
// transaction when the manual/quick/farmer paths themselves have parity.
export function stampFarmHarvestBatch(warehouse:CarryWarehouse,land:HarvestLand,harvestedPlanterPercent?:number,friendshipPercent?:number){
 const {landId,plantedAt}=land;
 if(plantedAt===null||!Number.isSafeInteger(plantedAt)||plantedAt<0)throw new Error("FARM_HARVEST_INVALID_BATCH");
 const state=warehouse.harvestSettlementV1??emptySettlement;
 const planterPercent=harvestedPlanterPercent??readFieldBonusSources(warehouse,landId,plantedAt).planter.harvest;
 if(!validPlanter(planterPercent)||!validFriend(friendshipPercent))throw new Error("FARM_HARVEST_INVALID_BATCH");
 return {...warehouse,harvestSettlementV1:{...state,batchByLand:{...state.batchByLand,
   [landId]:{plantedAt,planterPercent,...friendshipPercent===undefined?{}:{friendshipPercent}}}}};
}
export function readFarmHarvestCarry(warehouse:CarryWarehouse,landId:FarmLandId){
 const value=warehouse.harvestSettlementV1?.carryByLand?.[landId]??0;
 if(!Number.isSafeInteger(value)||value<0||value>99)throw new Error("FARM_HARVEST_INVALID_CARRY");
 return value;
}
export function forgetFarmHarvestBatch(warehouse:CarryWarehouse,land:HarvestLand){
 const state=warehouse.harvestSettlementV1;
 if(!state?.batchByLand[land.landId])return warehouse;
 const batchByLand={...state.batchByLand};delete batchByLand[land.landId];
 return {...warehouse,harvestSettlementV1:{...state,batchByLand}};
}
export function creditFarmHarvestCarry(input:{warehouse:CarryWarehouse;land:HarvestLand;rawQuantity:number;
  firstFarmEnteredAt?:number|null;harvestedAt:number;formationPercentAtHarvest?:number;spiritHarvestPercent?:number}){
 const {warehouse,land,rawQuantity,firstFarmEnteredAt,harvestedAt}=input;
 const state=warehouse.harvestSettlementV1;
 const batch=state?.batchByLand?.[land.landId];
 if(!state||!batch||batch.plantedAt!==land.plantedAt)return null;
 if(!validPlanter(batch.planterPercent)||!validFriend(batch.friendshipPercent)||
    !Number.isSafeInteger(harvestedAt)||batch.plantedAt>harvestedAt)throw new Error("FARM_HARVEST_INVALID_BATCH");
 const {formation}=readFieldBonusSources(warehouse,land.landId,harvestedAt);
 const exact=calculateUnroundedFieldBonus(1,rawQuantity,{
   formation:{growth:0,harvest:input.formationPercentAtHarvest??formation.harvest},
   planter:{growth:0,harvest:batch.planterPercent},
   friends:{growth:0,harvest:batch.friendshipPercent??0},
   spiritBeast:{growth:0,harvest:land.landId<=5?input.spiritHarvestPercent??0:0},
 },{firstFarmEnteredAt:firstFarmEnteredAt??0,harvestedAt});
 const carryIn=readFarmHarvestCarry(warehouse,land.landId);
 const total=exact.cropUnits.numerator+carryIn;
 if(!Number.isSafeInteger(total))throw new Error("FARM_HARVEST_INVALID_CARRY");
 const creditedQuantity=Math.floor(total/100),carryOut=total%100;
 const cleared=forgetFarmHarvestBatch(warehouse,land);
 const next={...cleared,harvestSettlementV1:{batchByLand:cleared.harvestSettlementV1!.batchByLand,
   carryByLand:{...state.carryByLand,[land.landId]:carryOut}}};
 const {crops}=depositHarvest(next,land.landId,creditedQuantity);
 const harvestCarry:Receipt={landId:land.landId,cropHundredths:exact.cropUnits.numerator,carryIn,carryOut,creditedQuantity};
 return {warehouse:{...next,crops},creditedQuantity,harvestCarry};
}

export function addWholeHarvestToReceipt(receipt:Receipt,whole:number):Receipt {
  if(!Number.isSafeInteger(whole)||whole<0)throw new Error("FARM_HARVEST_INVALID_WHOLE_CREDIT");
  if(whole===0)return receipt;
  const units=whole*100;
  const cropHundredths=receipt.cropHundredths+units;
  const creditedQuantity=receipt.creditedQuantity+whole;
  if(!Number.isSafeInteger(units)||!Number.isSafeInteger(cropHundredths)||!Number.isSafeInteger(creditedQuantity))
    throw new Error("FARM_HARVEST_INVALID_WHOLE_CREDIT");
  return {...receipt,cropHundredths,creditedQuantity};
}

// Read-only reproduction of the released 0051 HUD; exactPlants is in hundredths.
export function projectFarmHarvestCarryOverview(input:{
 active:boolean; now:number; firstFarmEnteredAt:number; warehouse:CarryWarehouse; spiritYieldPercent:number;
}) {
  if(!input.active && !input.warehouse?.harvestSettlementV1) return null;
  return {active:input.active,fields:FARM_V2_LANDS.map(({id,capacity})=>{
    const carry=readFarmHarvestCarry(input.warehouse,id);
    if(!input.active) return {id,carry};
    const source=readFieldBonusSources(input.warehouse,id,input.now);
    const spirit=id<=5 ? input.spiritYieldPercent : 0;
    const ratio=calculateUnroundedFieldBonus(growthDurationMs(id),capacity,
      {...source,spiritBeast:{growth:0,harvest:spirit}},
      {firstFarmEnteredAt:input.firstFarmEnteredAt,harvestedAt:input.now});
    return {id,carry,nextMs:Math.ceil(ratio.growthMs.numerator/ratio.growthMs.denominator),
      exactPlants:ratio.cropUnits.numerator,planter:source.planter,nonNewbie:totalFieldBonusPercent(source),spirit};
  })};
}
