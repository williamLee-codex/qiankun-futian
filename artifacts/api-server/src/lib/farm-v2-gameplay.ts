import { recordFarmAttendance } from "../../../qiankun-farm/src/game/v2/formationSourcesRuntime";
import { and, eq } from "drizzle-orm";
import { farmV2PlayerStateTable, farmV2LandTable } from "@workspace/db";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { decodeFarmAccessState } from "./farm-v2-json-codecs";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { settleAndClaimChaosSeeds } from "../../../qiankun-farm/src/game/v2/chaosClaimTransaction";
import type { MissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { farmerMissionState } from "../../../qiankun-farm/src/game/v2/farmerMissionEvents";
import {
  setFarmerLandEnabled,
  type FarmerSettlementActivity,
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
import { executeHistoricFarmerLandTransaction0051 } from "../../../qiankun-farm/src/game/v2/historicFarmerLandTransaction0051";
import { executeFarmerLandTransaction } from "../../../qiankun-farm/src/game/v2/farmerLandTransaction";
import { addLinlangGrowthSpeed, linlangGrowthUnitsForDisplay, linlangYieldUnitsForDisplay } from "./farm-v2-linlang-growth";
import { applyGrowthSpeed, formationBonuses } from "../../../qiankun-farm/src/game/v2/formationEffects";
import { totalFieldBonusPercent } from "../../../qiankun-farm/src/game/v2/farmAdditiveFieldBonuses";
import { readLinlangHarvestBatch, type LinlangYieldWarehouse } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
import { addWholeHarvestToReceipt } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { readFarmHarvestHistory0051 } from "./farm-v2-harvest-history-0051";
import { redeemArmedDouble } from "./farm-v2-double-harvest-receipt";
import { attachRankEarnings, farmRankCaptureEnabled, settledHarvestRank } from "./farm-v2-rank-receipt";
import { farmerActivityWithin0051Window, requireFarmerHarvestHistory0051 } from "./farm-v2-farmer-write-guard-0051";
import { releasedFarmerSpiritOptions } from "./farm-v2-farmer-released-spirit";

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
      const previousWarehouse = player.warehouseState as Parameters<typeof executeHistoricFarmerLandTransaction0051>[0]["warehouse"];
      const lands = rows.map(farmV2LandRowToEntity);
      const candidates = farmer.entitled ? lands.filter((land) => {
        if (!land.accessActive || !farmer.enabledByLand[land.landId]) return false;
        if ((land.lifecycle === "GROWING" || land.lifecycle === "MATURE") &&
            land.plantedAt !== null && land.maturesAt !== null && land.maturesAt <= now) return true;
        return (land.lifecycle === "EMPTY" || land.lifecycle === "LOCKED") &&
          previousWarehouse.seeds[land.landId] >= FARM_V2_LANDS[land.landId - 1].capacity;
      }) : [];
      const { history, stampNewHarvestBatches } = await requireFarmerHarvestHistory0051({
        userId: input.userId, now, candidates, previousWarehouse,
      }, {
        readEnrollment: (at) => readFarmHarvestEnrollment(tx, at),
        readHistory: (userId, since, until) => readFarmHarvestHistory0051(tx, userId, since, until),
      });
      const spirit = await releasedFarmerSpiritOptions(tx, {
        userId: input.userId, now, petState: player.petState, effectivePaidCrystals: player.effectivePaidCrystals, candidates,
      });
      const farmerActivity: FarmerSettlementActivity[] = [];
      const recordActivity = (activity: FarmerSettlementActivity) => {
        if (farmerActivityWithin0051Window(now, activity.occurredAt)) farmerActivity.push(activity);
      };
      const rankings: ReturnType<typeof settledHarvestRank>[] = [];
      const harvestCarry: Parameters<typeof addWholeHarvestToReceipt>[0][] = [];
      const captureRank = history !== undefined && farmRankCaptureEnabled();
      let warehouse: typeof previousWarehouse = recordFarmAttendance(previousWarehouse, now);
      let missions = player.missionState as MissionState;
      let creditedQuantity = 0;
      for (const [index, row] of rows.entries()) {
        const land = lands[index];
        // The locked warehouse proves what is on display now, not what was on
        // display at an earlier simulated offline sow. Never backdate this rate.
        const linlangUnitsNow = linlangYieldUnitsForDisplay(warehouse, process.env.FARM_V2_LINLANG_DISPLAY_ENABLED);
        const linlangYieldUnitsAt = (_landId: number, plantedAt: number) =>
          plantedAt === now && linlangUnitsNow > 0 ? linlangUnitsNow : undefined;
        const linlangGrowthUnitsNow = linlangGrowthUnitsForDisplay(warehouse, process.env.FARM_V2_LINLANG_DISPLAY_ENABLED,
          process.env.FARM_V2_LINLANG_GROWTH_BONUS_ENABLED);
        const linlangGrowthDurationAt = (landId: typeof land.landId, plantedAt: number) => {
          if (plantedAt !== now || linlangGrowthUnitsNow <= 0) return undefined;
          const definition = FARM_V2_LANDS[landId - 1];
          const formation = formationBonuses(warehouse, now);
          const harvestedSources = stampNewHarvestBatches ? history?.sourceAt(landId, now) : undefined;
          const growthSpeed = harvestedSources
            ? { numerator: 100 + totalFieldBonusPercent(harvestedSources).growth, denominator: 100 }
            : formation.growthSpeed;
          return applyGrowthSpeed(definition.growthHours * 3600000, {
            ...formation, growthSpeed: addLinlangGrowthSpeed(growthSpeed, linlangGrowthUnitsNow),
          });
        };
        const canSowWithLinlangNow = (linlangUnitsNow > 0 || linlangGrowthUnitsNow > 0) && farmer.entitled && farmer.enabledByLand[land.landId]
          && land.accessActive && previousWarehouse.seeds[land.landId] >= FARM_V2_LANDS[land.landId - 1].capacity
          && (land.lifecycle === "EMPTY" || land.lifecycle === "LOCKED" || land.maturesAt === now);
        const args = { farmer, land, warehouse, firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(), now, onActivity: recordActivity,
          linlangYieldUnitsAt, linlangGrowthDurationAt, ...spirit };
        const result: ReturnType<typeof executeHistoricFarmerLandTransaction0051> = history
          ? executeHistoricFarmerLandTransaction0051({
              ...args, harvestCutoverMs: history.epoch, harvestSourceAt: history.sourceAt,
              growthAt: history.growthAt, stampNewHarvestBatches,
              onRankHarvest: captureRank ? (batch) => rankings.push(settledHarvestRank(
                input.userId, input.requestId, batch.occurredAt, `farmer:${land.landId}:${batch.occurredAt}`,
                land.landId, batch.creditedQuantity, batch.newcomerExtraQuantity,
              )) : undefined,
            })
          : spirit.fixedSpiritYieldAt || spirit.waiveSeedDebit || canSowWithLinlangNow || readLinlangHarvestBatch(
                (warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[land.landId], land.plantedAt,
              ) > 0
            ? executeHistoricFarmerLandTransaction0051(args)
            : executeFarmerLandTransaction(args);
        warehouse = result.warehouse;
        creditedQuantity += result.creditedHarvestQuantity;
        let carry = result.harvestCarry;
        if (history && result.creditedHarvestQuantity > 0) {
          const doubled = await redeemArmedDouble(tx, { actorId: input.userId, requestId: input.requestId, landId: land.landId, warehouse });
          warehouse = doubled.warehouse;
          creditedQuantity += doubled.bonus;
          if (carry) carry = addWholeHarvestToReceipt(carry, doubled.bonus);
          if (captureRank && doubled.bonus > 0) rankings.push(settledHarvestRank(
            input.userId, input.requestId, now, `farmer:talisman:${land.landId}`, land.landId, doubled.bonus, 0,
          ));
        }
        if (carry) harvestCarry.push(carry);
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
      missions = farmerMissionState(missions, farmerActivity, now);
      const previousMissions = player.missionState as MissionState;
      if (JSON.stringify(previousWarehouse) !== JSON.stringify(warehouse)
        || JSON.stringify(previousMissions) !== JSON.stringify(missions)) await tx
        .update(farmV2PlayerStateTable)
        .set({ warehouseState: warehouse, missionState: missions, updatedAt: new Date(now) })
        .where(eq(farmV2PlayerStateTable.userId, input.userId));
      return history ? attachRankEarnings({
        warehouse, creditedQuantity, farmerActivity, ...harvestCarry.length ? { harvestCarry } : {},
      }, rankings) : { warehouse, creditedQuantity, ...(farmerActivity.length ? { farmerActivity } : {}) };
    },
  });
}
