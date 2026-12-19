import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import { addWholeHarvestToReceipt } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { isFarmHarvestBatchStamped } from "./farm-v2-harvest-input-0051";
import { redeemArmedDouble } from "./farm-v2-double-harvest-receipt";

type StampedFarmWarehouse = FarmWarehouse & Parameters<typeof isFarmHarvestBatchStamped>[0];
type Carry = Parameters<typeof addWholeHarvestToReceipt>[0];
type LandIdentity = {landId:FarmLandId; plantedAt:number|null};
type Outcome<L,M> = {land:L; warehouse:StampedFarmWarehouse; missions:M; creditedQuantity:number;
  newcomerExtraQuantity:number; harvestCarry?:Carry};

// Unmounted. Caller holds the request journal and owner/land locks, supplies
// the verified 0051 owner settlement, then persists one durable receipt.
export async function coordinateQuickFarmV2Harvest0051<L extends LandIdentity,M,R=unknown>(
  tx: Parameters<typeof redeemArmedDouble>[0],
  input: {userId:string; requestId:string; harvest:readonly FarmLandId[]; lands:Map<FarmLandId,L>;
    warehouse:StampedFarmWarehouse; missions:M; firstFarmEnteredAt:number; now:number},
  dependencies: {
    readFixedYield: () => Promise<0|10|15>;
    settle: (input:{state:{land:L;warehouse:StampedFarmWarehouse;missions:M}; firstFarmEnteredAt:number;
      now:number; fixedSpiritYieldPercent:0|10|15; additiveHarvest:boolean}) => Outcome<L,M>;
    settledRank?: (input:{userId:string;requestId:string;occurredAt:number;part:string;landId:FarmLandId;
      creditedQuantity:number;newcomerExtraQuantity:number}) => R;
  },
  env: Record<string,string|undefined> = {},
) {
  const lands = new Map(input.lands);
  const changed = new Set<FarmLandId>(), harvestCarry: Carry[] = [], rankings: (R|null)[] = [];
  let {warehouse,missions} = input;
  const fixedSpiritYieldPercent = input.harvest.some(id=>id<=5) ? await dependencies.readFixedYield() : 0;
  for (const landId of input.harvest) {
    const land=lands.get(landId);
    if (!land) throw new Error("FARM_LAND_NOT_FOUND");
    const result = dependencies.settle({state:{land,warehouse,missions},
      firstFarmEnteredAt:input.firstFarmEnteredAt, now:input.now, fixedSpiritYieldPercent,
      additiveHarvest:isFarmHarvestBatchStamped(warehouse,landId,land.plantedAt)});
    if (result.land.landId!==landId || !Number.isSafeInteger(result.newcomerExtraQuantity))
      throw new Error("FARM_0051_HARVEST_SETTLEMENT_NOT_VERIFIED");
    lands.set(landId,result.land);
    const doubled = await redeemArmedDouble(tx,{actorId:input.userId,requestId:input.requestId,landId,warehouse:result.warehouse},env);
    warehouse=doubled.warehouse;
    if(result.harvestCarry)harvestCarry.push(addWholeHarvestToReceipt(result.harvestCarry,doubled.bonus));
    rankings.push(dependencies.settledRank?.({userId:input.userId,requestId:input.requestId,occurredAt:input.now,
      part:"quick:"+landId,landId,creditedQuantity:result.creditedQuantity+doubled.bonus,newcomerExtraQuantity:result.newcomerExtraQuantity}) ?? null);
    missions=result.missions;
    changed.add(landId);
  }
  return {lands,warehouse,missions,changed,harvestCarry,rankings};
}
