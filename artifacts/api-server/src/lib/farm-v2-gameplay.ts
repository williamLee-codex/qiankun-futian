import {readFarmFriendBonusInTransaction} from "./farm-v2-friend-bonus";
import type { HarvestCarry } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { additiveFarmHarvestCutoverMs } from "./farm-v2-harvest-policy";
import { redeemArmedDouble } from "./farm-v2-active-talisman-effect";
import { recordFarmAttendance } from "../../../qiankun-farm/src/game/v2/formationSourcesRuntime";
import { and, eq } from "drizzle-orm";
import { farmV2PlayerStateTable, farmV2LandTable } from "@workspace/db";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { decodeFarmAccessState } from "./farm-v2-json-codecs";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { settleAndClaimChaosSeeds } from "../../../qiankun-farm/src/game/v2/chaosClaimTransaction";
import { executeFarmerLandTransaction } from "../../../qiankun-farm/src/game/v2/farmerLandTransaction";
import { readFarmerEffectsAt } from "./farm-v2-farmer-growth-history";
import { readFarmerSpiritAt } from "./farm-v2-farmer-spirit-history";
import {
  setFarmerLandEnabled,
  type FarmerActivity,
  type FarmerState,
} from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import type { ChaosSeedState } from "../../../qiankun-farm/src/game/v2/chaosSeedRuntime";
import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import {
  farmV2LandRowToEntity,
  farmV2LandEntityToPersistence,
} from "./farm-v2-mappers";

type Input = { userId: string; requestId: string; now?: number };
export function claimFarmV2ChaosSeeds(input: Input) {
  const now = input.now ?? Date.now();
  return runFarmV2IdempotentMutation({
    userId: input.userId,
    requestId: input.requestId,
    action: "CHAOS_CLAIM",
    execute: async (tx) => {
      const [player] = await tx
        .select()
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId))
        .for("update");
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      const access = decodeFarmAccessState(player.accessState);
      const qualification =
        farmAuthorityContext.getStore()?.qualification ??
        player.effectivePaidCrystals;
      if (
        qualification < 600 ||
        !access.accessActive.has(6) ||
        !player.chaosSeedState
      )
        throw new Error("LAND_NOT_ACCESSIBLE");
      const result = settleAndClaimChaosSeeds({
        state: player.chaosSeedState as ChaosSeedState,
        access,
        warehouse: player.warehouseState as FarmWarehouse,
        now,
      });
      await tx
        .update(farmV2PlayerStateTable)
        .set({
          warehouseState: result.warehouse,
          chaosSeedState: result.state,
          updatedAt: new Date(now),
        })
        .where(eq(farmV2PlayerStateTable.userId, input.userId));
      return result;
    },
  });
}
export function configureFarmV2Farmer(
  input: Input & { landId: number; enabled: boolean },
) {
  if (!Number.isInteger(input.landId) || input.landId < 1 || input.landId > 6)
    throw new Error("INVALID_FARM_LAND_ID");
  if (typeof input.enabled !== "boolean")
    throw new Error("INVALID_FARMER_PREFERENCE");
  return runFarmV2IdempotentMutation({
    userId: input.userId,
    requestId: input.requestId,
    action: `FARMER_PREF:${input.landId}:${input.enabled}`,
    execute: async (tx) => {
      const [player] = await tx
        .select()
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId))
        .for("update");
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      if (
        (farmAuthorityContext.getStore()?.qualification ??
          player.effectivePaidCrystals) < 999
      )
        throw new Error("FARMER_NOT_ENTITLED");
      const farmer = setFarmerLandEnabled(
        player.farmerState as FarmerState,
        input.landId as FarmLandId,
        input.enabled,
      );
      await tx
        .update(farmV2PlayerStateTable)
        .set({
          farmerState: farmer,
          updatedAt: new Date(input.now ?? Date.now()),
        })
        .where(eq(farmV2PlayerStateTable.userId, input.userId));
      return { farmer };
    },
  });
}
export function settleFarmV2Farmer(input: Input) {
  const now = input.now ?? Date.now();
  return runFarmV2IdempotentMutation({
    userId: input.userId,
    requestId: input.requestId,
    action: "FARMER_SETTLE",
    execute: async (tx) => {
      const [player] = await tx
        .select()
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId))
        .for("update");
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      const farmer = {
        ...(player.farmerState as FarmerState),
        entitled:
          (farmAuthorityContext.getStore()?.qualification ??
            player.effectivePaidCrystals) >= 999,
      };
      const rows = await tx
        .select()
        .from(farmV2LandTable)
        .where(eq(farmV2LandTable.userId, input.userId))
        .orderBy(farmV2LandTable.landId)
        .for("update");
      if (rows.length !== 6) throw new Error("FARM_INITIALIZATION_INCOMPLETE");
      if (!player.firstFarmEnteredAt)
        throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
      const previousWarehouse = player.warehouseState as FarmWarehouse;
      const automated = farmer.entitled ? rows.filter(
        row => row.accessActive && farmer.enabledByLand[row.landId as FarmLandId],
      ) : [];
      const harvestCutoverMs=additiveFarmHarvestCutoverMs();
      const earliestSow = Math.min(now, ...automated.map(row =>
        (harvestCutoverMs !== undefined ? row.plantedAt : row.maturesAt)?.getTime() ?? now,
      ));
      const effects = automated.length ? await readFarmerEffectsAt(tx,input.userId,earliestSow,now,harvestCutoverMs) : undefined;
      const harvestDue = harvestCutoverMs !== undefined && now >= harvestCutoverMs && effects?.harvestSourceAt &&
        automated.some(row => row.maturesAt && row.maturesAt.getTime() <= now);
      const spiritHarvestAt = harvestDue ? await readFarmerSpiritAt(tx,input.userId,earliestSow,now) : undefined;
      // A new batch starting now is eligible. Previously elapsed sow times
      // must not inherit a friend count observed only at this login.
      const liveSow = effects?.growthAt && effects.harvestSourceAt && harvestCutoverMs!==undefined
        && automated.some(row=>row.lifecycle==="EMPTY" || row.maturesAt?.getTime()===now);
      const friendshipPercentNow=liveSow ? (await readFarmFriendBonusInTransaction(tx,input.userId))?.percent : undefined;
      let warehouse = recordFarmAttendance(previousWarehouse, now);
      let creditedQuantity = 0;
      const harvestCarry:HarvestCarry[]=[];
      // The DB applies the authoritative Taipei 05:00 boundary; omit old catch-up events.
      const farmerActivity: FarmerActivity[] = [];
      for (const row of rows) {
        const land = farmV2LandRowToEntity(row);
        const result = executeFarmerLandTransaction({
          farmer,
          land,
          warehouse,
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
          now,
          growthAt: effects?.growthAt,
          harvestSourceAt:effects?.harvestSourceAt,
          spiritHarvestAt,
          harvestCutoverMs,
          friendshipPercentNow,
          onActivity: (activity) => {
            if (activity.occurredAt > now - 24 * 3_600_000 && activity.occurredAt <= now)
              farmerActivity.push(activity);
          },
        });
        warehouse = result.warehouse;
        creditedQuantity += result.creditedHarvestQuantity;
        if (result.creditedHarvestQuantity > 0) {
          const doubled = await redeemArmedDouble(tx, {actorId: input.userId, requestId: input.requestId, landId: land.landId, warehouse});
          warehouse = doubled.warehouse;
          creditedQuantity += doubled.bonus;
          if(result.harvestCarry) harvestCarry.push({...result.harvestCarry,creditedQuantity:result.harvestCarry.creditedQuantity+doubled.bonus});
        }
        if (JSON.stringify(land) === JSON.stringify(result.land)) continue;
        await tx
          .update(farmV2LandTable)
          .set({
            ...farmV2LandEntityToPersistence(result.land),
            version: row.version + 1,
          })
          .where(
            and(
              eq(farmV2LandTable.userId, input.userId),
              eq(farmV2LandTable.landId, row.landId),
            ),
          );
      }
      if (JSON.stringify(previousWarehouse) !== JSON.stringify(warehouse)) await tx
        .update(farmV2PlayerStateTable)
        .set({ warehouseState: warehouse, updatedAt: new Date(now) })
        .where(eq(farmV2PlayerStateTable.userId, input.userId));
      return { warehouse, creditedQuantity, farmerActivity, ...(harvestCarry.length?{harvestCarry}:{}) };
    },
  });
}
