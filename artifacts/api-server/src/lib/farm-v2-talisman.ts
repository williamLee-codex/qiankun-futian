import { redeemArmedDouble } from "./farm-v2-active-talisman-effect";
import { and, eq, sql } from "drizzle-orm";
import { farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import { executeTalismanHarvest, type FarmTalisman } from "../../../qiankun-farm/src/game/v2/talismanEffects";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import type { MissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { farmV2LandEntityToPersistence, farmV2LandRowToEntity } from "./farm-v2-mappers";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { assertLandAssetsFree } from "./farm-v2-reservation-guard";

export function useFarmV2Talisman(input: {userId:string;requestId:string;item:FarmTalisman;landId:number|null}) {
  const {userId,requestId,item,landId}=input;
  if (!["farm_protection_1h","instant_harvest","double_harvest"].includes(item) ||
      (item === "farm_protection_1h" ? landId !== null : landId === null || !Number.isInteger(landId) || landId<1 || landId>6)) {
    throw new Error("INVALID_FARM_TALISMAN");
  }
  return runFarmV2IdempotentMutation({
    userId,requestId,action:`TALISMAN:${item}:${landId ?? "all"}`,
    execute: async tx => {
      const [player]=await tx.select().from(farmV2PlayerStateTable).where(eq(farmV2PlayerStateTable.userId,userId)).for("update").limit(1);
      if(!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      const now=new Date();
      const consume=async()=> {
        const result=await tx.execute(sql`select farm_v2_rewards.consume_talisman(${userId},${requestId},${item},${landId}) as result`);
        return (result.rows[0] as {result:{protectionExpiresAt:string|null}}).result;
      };
      if(item==="farm_protection_1h") {
        const debit=await consume();
        if(!debit.protectionExpiresAt) throw new Error("FARM_TALISMAN_PROTECTION_FAILED");
        return {successful:true,protectionExpiresAt:debit.protectionExpiresAt};
      }
      if (item === 'double_harvest') {
        if(landId===null) throw new Error('INVALID_FARM_TALISMAN');
        await assertLandAssetsFree(tx as never,userId,requestId,landId,'WORKSHOP_RECOVERY_REQUIRED');
        await tx.execute(sql`select farm_v2_rewards.arm_double_harvest(${userId},${requestId},${landId})`);
        return {successful:true,armedLandId:landId};
      }
      if(landId===null || !player.firstFarmEnteredAt) throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
      await assertLandAssetsFree(tx as never,userId,requestId,landId,"WORKSHOP_RECOVERY_REQUIRED");
      const [row]=await tx.select().from(farmV2LandTable)
        .where(and(eq(farmV2LandTable.userId,userId),eq(farmV2LandTable.landId,landId))).for("update").limit(1);
      if(!row) throw new Error("FARM_LAND_NOT_FOUND");
      const result=executeTalismanHarvest({
        state:{land:farmV2LandRowToEntity(row),warehouse:player.warehouseState as FarmWarehouse,missions:player.missionState as MissionState},
        firstFarmEnteredAt:player.firstFarmEnteredAt.getTime(),now:now.getTime(),kind:item,
      });
      await consume();
      const doubled = await redeemArmedDouble(tx,{actorId:userId,requestId,landId:result.land.landId,warehouse:result.warehouse});
      const updated=await tx.update(farmV2LandTable)
        .set({...farmV2LandEntityToPersistence(result.land),version:row.version+1})
        .where(and(eq(farmV2LandTable.userId,userId),eq(farmV2LandTable.landId,landId),eq(farmV2LandTable.version,row.version)))
        .returning({version:farmV2LandTable.version});
      if(updated.length!==1) throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");
      await tx.update(farmV2PlayerStateTable).set({warehouseState:doubled.warehouse,missionState:result.missions,updatedAt:now})
        .where(eq(farmV2PlayerStateTable.userId,userId));
      return {successful:true,land:result.land,creditedQuantity:result.creditedQuantity+doubled.bonus,warehouse:doubled.warehouse,missions:result.missions};
    },
  });
}
