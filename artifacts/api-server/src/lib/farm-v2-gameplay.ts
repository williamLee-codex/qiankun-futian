import { recordFarmAttendance } from "../../../qiankun-farm/src/game/v2/formationSourcesRuntime";
import { and, eq } from "drizzle-orm";
import { farmV2PlayerStateTable, farmV2LandTable } from "@workspace/db";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { decodeFarmAccessState } from "./farm-v2-json-codecs";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { settleAndClaimChaosSeeds } from "../../../qiankun-farm/src/game/v2/chaosClaimTransaction";
import { executeFarmerLandTransaction } from "../../../qiankun-farm/src/game/v2/farmerLandTransaction";
import {
  setFarmerLandEnabled,
  type FarmerState,
} from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import type { ChaosSeedState } from "../../../qiankun-farm/src/game/v2/chaosSeedRuntime";
import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import {
  farmV2LandRowToEntity,
  farmV2LandEntityToPersistence,
} from "./farm-v2-mappers";

import { FARM_V2_LANDS } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import { readFarmHarvestEnrollment } from "./farm-v2-harvest-carry-policy";
import { requireFarmerHarvestHistory0051 } from "./farm-v2-farmer-write-guard-0051";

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
      const previousWarehouse = player.warehouseState as FarmWarehouse &
        Parameters<typeof requireFarmerHarvestHistory0051>[0]["previousWarehouse"];
      const lands = rows.map(farmV2LandRowToEntity);
      const candidates = farmer.entitled ? lands.filter((land) => {
        if (!land.accessActive || !farmer.enabledByLand[land.landId]) return false;
        if ((land.lifecycle === "GROWING" || land.lifecycle === "MATURE") &&
            land.plantedAt !== null && land.maturesAt !== null && land.maturesAt <= now) return true;
        return (land.lifecycle === "EMPTY" || land.lifecycle === "LOCKED") &&
          previousWarehouse.seeds[land.landId] >= FARM_V2_LANDS[land.landId - 1].capacity;
      }) : [];
      await requireFarmerHarvestHistory0051({
        userId: input.userId, now, candidates, previousWarehouse,
      }, {
        readEnrollment: (at) => readFarmHarvestEnrollment(tx, at),
        // This retained settlement engine cannot consume a historic snapshot.
        // Never permit stamped or newly enrolled batches through its legacy path.
        readHistory: async () => undefined,
      });
      let warehouse = recordFarmAttendance(previousWarehouse, now);
      let creditedQuantity = 0;
      for (const [index, row] of rows.entries()) {
        const land = lands[index];
        const result = executeFarmerLandTransaction({
          farmer,
          land,
          warehouse,
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
          now,
        });
        warehouse = result.warehouse;
        creditedQuantity += result.creditedHarvestQuantity;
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
      return { warehouse, creditedQuantity };
    },
  });
}
