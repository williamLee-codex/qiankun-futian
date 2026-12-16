import { expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { addWholeHarvestToReceipt, creditFarmHarvestCarry, readFarmHarvestCarry, stampFarmHarvestBatch } from "./farmHarvestCarry";

const started=Date.UTC(2026,11,10), end=started+3600000;
const plot={landId:1 as const,plantedAt:started};
it("uses frozen planter and friendship, adds newbie, formation and spirit once, and preserves exact cents",()=>{
 const a=stampFarmHarvestBatch(createEmptyFarmWarehouse(),plot,3,2);
 const old={...a,harvestSettlementV1:{...a.harvestSettlementV1,carryByLand:{1:40 as const}}};
 const r=creditFarmHarvestCarry({warehouse:old,land:plot,rawQuantity:3,firstFarmEnteredAt:started-1000,
   harvestedAt:end,formationPercentAtHarvest:15,spiritHarvestPercent:10})!;
 expect(r.harvestCarry).toEqual({landId:1,cropHundredths:1890,carryIn:40,carryOut:30,creditedQuantity:19});
 expect(r.warehouse.crops[1]).toBe(19);
 expect(r.warehouse.harvestSettlementV1.batchByLand[1]).toBeUndefined();
 expect(readFarmHarvestCarry(r.warehouse,1)).toBe(30);
 expect(creditFarmHarvestCarry({warehouse:r.warehouse,land:plot,rawQuantity:3,firstFarmEnteredAt:started,harvestedAt:end})).toBeNull();
});
it("does not apply a stale stamp or spirit to sixth field",()=>{
 const six={landId:6 as const,plantedAt:started};
 const warehouse=stampFarmHarvestBatch(createEmptyFarmWarehouse(),six,0);
 expect(creditFarmHarvestCarry({warehouse,land:{...six,plantedAt:end},rawQuantity:1,harvestedAt:end})).toBeNull();
 const r=creditFarmHarvestCarry({warehouse,land:six,rawQuantity:1,harvestedAt:end,spiritHarvestPercent:15})!;
 expect(r.creditedQuantity).toBe(1);
 expect(r.harvestCarry.cropHundredths).toBe(100);
});
it("does not reinterpret corrupted legacy carry or unknown planter rates",()=>{
 expect(()=>stampFarmHarvestBatch(createEmptyFarmWarehouse(),plot,2)).toThrow("FARM_HARVEST_INVALID_BATCH");
 const warehouse={...stampFarmHarvestBatch(createEmptyFarmWarehouse(),plot,0),harvestSettlementV1:{batchByLand:{},carryByLand:{1:100}}};
 expect(()=>readFarmHarvestCarry(warehouse,1)).toThrow("FARM_HARVEST_INVALID_CARRY");
});

it("credits an approved whole-crop redemption without reusing or altering the sub-crop carry",()=>{
 const receipt={landId:1 as const,cropHundredths:1890,carryIn:40,carryOut:30,creditedQuantity:19};
 expect(addWholeHarvestToReceipt(receipt,0)).toBe(receipt);
 expect(addWholeHarvestToReceipt(receipt,3)).toEqual({...receipt,cropHundredths:2190,creditedQuantity:22});
 expect(()=>addWholeHarvestToReceipt(receipt,-1)).toThrow("FARM_HARVEST_INVALID_WHOLE_CREDIT");
 expect(()=>addWholeHarvestToReceipt(receipt,Number.MAX_SAFE_INTEGER)).toThrow("FARM_HARVEST_INVALID_WHOLE_CREDIT");
});
