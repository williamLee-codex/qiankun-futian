import { planFarmInstantHarvest } from "../../../qiankun-farm/src/game/v2/farmInstantHarvest";
import { executeOwnerHarvestTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { and, eq, sql } from "drizzle-orm";
import { farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import type { FarmTalisman } from "../../../qiankun-farm/src/game/v2/talismanEffects";
import { depositHarvest, type FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import type { MissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { farmV2LandEntityToPersistence, farmV2LandRowToEntity } from "./farm-v2-mappers";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { assertOwnerAssetsFree } from "./farm-v2-reservation-guard";

export function useFarmV2Talisman(input: {userId:string;requestId:string;item:FarmTalisman;landId:number|null}) {
  const {userId,requestId,item,landId}=input;
  if (!["farm_protection_1h","instant_harvest","double_harvest"].includes(item) ||
      (item === "farm_protection_1h" ? landId !== null :
       landId !== null && (!Number.isInteger(landId) || landId<1 || landId>6))) {
    throw new Error("INVALID_FARM_TALISMAN");
  }
  return runFarmV2IdempotentMutation({
    userId,requestId,action:`TALISMAN:${item}:${landId ?? "all"}`,
    execute: async tx => {
      // Completed former per-field requests replay before this execute callback.
      // A stale tab must not start a new single-field debit or arm.
      if(item!=="farm_protection_1h" && landId!==null) throw new Error("FARM_TALISMAN_REFRESH_REQUIRED");
      const [player]=await tx.select().from(farmV2PlayerStateTable).where(eq(farmV2PlayerStateTable.userId,userId)).for("update").limit(1);
      if(!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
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
        await assertOwnerAssetsFree(tx as never,userId,requestId,'WORKSHOP_RECOVERY_REQUIRED');
        const armed = await tx.execute(sql`select to_jsonb(farm_v2_rewards.arm_double_harvest_all(${userId},${requestId})) as lands`);
        return {successful:true,armedLandIds:(armed.rows[0] as {lands:number[]}).lands};
      }
      if(!player.firstFarmEnteredAt) throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
      await assertOwnerAssetsFree(tx as never,userId,requestId,'WORKSHOP_RECOVERY_REQUIRED');
      const rows=await tx.select().from(farmV2LandTable).where(eq(farmV2LandTable.userId,userId))
        .orderBy(farmV2LandTable.landId).for("update");
      // Read the DB clock only after locking the player and current crop rows.
      const clock=await tx.execute(sql`select floor(extract(epoch from clock_timestamp())*1000)::double precision as ms`);
      const nowMs=(clock.rows[0] as {ms:number}|undefined)?.ms;
      if(!Number.isSafeInteger(nowMs)) throw new Error("FARM_CLOCK_UNAVAILABLE");
      const instantNow=new Date(nowMs!);
      const plans=rows.flatMap(row=>{
        const land=farmV2LandRowToEntity(row);
        const plan=planFarmInstantHarvest(land,nowMs!);
        return plan ? [{row,land,plan}] : [];
      });
      if(plans.length===0) throw new Error("FARM_TALISMAN_NO_ELIGIBLE_LANDS");
      await tx.execute(sql`select farm_v2_rewards.consume_instant_harvest_all(${userId},${requestId})`);

      let warehouse=player.warehouseState as FarmWarehouse;
      let missions=player.missionState as MissionState;
      let creditedQuantity=0;
      const harvestedLandIds:number[]=[];
      const acceleratedLandIds:number[]=[];
      for(const {row,land,plan} of plans) {
        if(plan.kind==="accelerate") {
          const changed=await tx.update(farmV2LandTable)
            .set({maturesAt:new Date(plan.maturesAt),version:row.version+1})
            .where(and(eq(farmV2LandTable.userId,userId),eq(farmV2LandTable.landId,land.landId),eq(farmV2LandTable.version,row.version)))
            .returning({version:farmV2LandTable.version});
          if(changed.length!==1) throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");
          acceleratedLandIds.push(land.landId);
          continue;
        }
        const harvest=executeOwnerHarvestTransaction({
          state:{land:{...land,lifecycle:"MATURE"},warehouse,missions},
          firstFarmEnteredAt:player.firstFarmEnteredAt.getTime(),now:nowMs!,
        });
        const arm=await tx.execute(sql`select farm_v2_rewards.finish_instant_harvest_double(${userId},${requestId},${land.landId},${instantNow.toISOString()}::timestamptz) as bonus`);
        const bonus=(arm.rows[0] as {bonus:number}|undefined)?.bonus;
        if(bonus===undefined||!Number.isSafeInteger(bonus)||bonus<0) throw new Error("INVALID_FARM_HARVEST_BONUS");
        warehouse=bonus ? depositHarvest(harvest.warehouse,land.landId,bonus) : harvest.warehouse;
        missions=harvest.missions;
        const changed=await tx.update(farmV2LandTable)
          .set({...farmV2LandEntityToPersistence(harvest.land),version:row.version+1})
          .where(and(eq(farmV2LandTable.userId,userId),eq(farmV2LandTable.landId,land.landId),eq(farmV2LandTable.version,row.version)))
          .returning({version:farmV2LandTable.version});
        if(changed.length!==1) throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");
        harvestedLandIds.push(land.landId);
        creditedQuantity+=harvest.creditedQuantity+bonus;
      }
      if(harvestedLandIds.length) await tx.update(farmV2PlayerStateTable)
        .set({warehouseState:warehouse,missionState:missions,updatedAt:instantNow})
        .where(eq(farmV2PlayerStateTable.userId,userId));
      return {successful:true,harvestedLandIds,acceleratedLandIds,creditedQuantity};
    },
  });
}
