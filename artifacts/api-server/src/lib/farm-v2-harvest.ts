import { sql, eq, and } from "drizzle-orm";
import { farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import { executeOwnerHarvestTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import type { MissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { farmV2LandEntityToPersistence, farmV2LandRowToEntity } from "./farm-v2-mappers";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { manualHarvest0051Inputs } from "./farm-v2-harvest-input-0051";
import { finalizeFarmV2ManualHarvest0051 } from "./farm-v2-manual-finalize-0051";
import { attachRankEarnings, readPublicFarmReceipt, settledHarvestRank, writeFarmReceipt } from "./farm-v2-rank-receipt";
import { executeOwnerHarvest0051 } from "../../../qiankun-farm/src/game/v2/ownerHarvest0051";

type FarmV2HarvestResponse = Omit<ReturnType<typeof executeOwnerHarvest0051>, "newcomerExtraQuantity">;

export async function harvestFarmV2Land(input: {
  requestId: string;
  userId: string;
  landId: number;
  now?: Date;
}) {
  if (!Number.isInteger(input.landId) || input.landId < 1 || input.landId > 6) {
    throw new Error("INVALID_FARM_LAND_ID");
  }
  const now = input.now ?? new Date();
  const releasedSettlement = process.env.FARM_V2_MANUAL_HARVEST_0051 === "1";

  return runFarmV2IdempotentMutation<FarmV2HarvestResponse>({
    requestId: input.requestId,
    userId: input.userId,
    action: `HARVEST:${input.landId}`,
    // Replay redaction remains active even after disabling the new settlement.
    receiptProtocol: { encode: writeFarmReceipt, decode: readPublicFarmReceipt },
    execute: async (tx) => {
      const [player] = await tx.select().from(farmV2PlayerStateTable).where(eq(farmV2PlayerStateTable.userId, input.userId)).for("update").limit(1);
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      if (!player.firstFarmEnteredAt) throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");

      const [landRow] = await tx.select().from(farmV2LandTable).where(and(eq(farmV2LandTable.userId, input.userId), eq(farmV2LandTable.landId, input.landId))).for("update").limit(1);
      if (!landRow) throw new Error("FARM_LAND_NOT_FOUND");

      if (releasedSettlement) {
        const land = farmV2LandRowToEntity(landRow);
        const warehouse = player.warehouseState as FarmWarehouse & Parameters<typeof manualHarvest0051Inputs>[1]["warehouse"];
        const verified = await manualHarvest0051Inputs(tx, {
          userId: input.userId, landId: land.landId, now, petState: player.petState,
          lastReconciled: player.effectivePaidCrystals, warehouse, plantedAt: land.plantedAt,
        });
        const settled = executeOwnerHarvest0051({
          state: {land, warehouse, missions: player.missionState as MissionState},
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(), now: now.getTime(), ...verified,
        });
        const finalized = await finalizeFarmV2ManualHarvest0051(tx, {
          userId: input.userId, requestId: input.requestId, landId: land.landId, now,
          lockedVersion: landRow.version, settled,
        }, {
          async writeLand(next, version) {
            const rows = await tx.update(farmV2LandTable).set({
              ...farmV2LandEntityToPersistence(next), version: version + 1,
            }).where(sql`user_id = ${input.userId} and land_id = ${input.landId} and version = ${version}`)
              .returning({ version: farmV2LandTable.version });
            return rows.length;
          },
          async writePlayer(nextWarehouse, missions, updatedAt) {
            await tx.update(farmV2PlayerStateTable).set({
              warehouseState: nextWarehouse, missionState: missions, updatedAt,
            }).where(sql`user_id = ${input.userId}`);
          },
        }, (rank) => settledHarvestRank(
          rank.userId, rank.requestId, rank.occurredAt, rank.part, rank.landId,
          rank.creditedQuantity, rank.newcomerExtraQuantity,
        ), process.env);
        return attachRankEarnings(finalized.result, [finalized.evidence as ReturnType<typeof settledHarvestRank>]);
      }

      const result = executeOwnerHarvestTransaction({
        state: {
          land: farmV2LandRowToEntity(landRow),
          warehouse: player.warehouseState as FarmWarehouse,
          missions: player.missionState as MissionState,
        },
        firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
        now: now.getTime(),
      });

      const persistedLand = farmV2LandEntityToPersistence(result.land);
      const updated = await tx.update(farmV2LandTable).set({
        ...persistedLand,
        version: landRow.version + 1,
      }).where(sql`user_id = ${input.userId} and land_id = ${input.landId} and version = ${landRow.version}`)
        .returning({ version: farmV2LandTable.version });
      if (updated.length !== 1) throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");

      await tx.update(farmV2PlayerStateTable).set({
        warehouseState: result.warehouse,
        missionState: result.missions,
        updatedAt: now,
      }).where(sql`user_id = ${input.userId}`);

      return {
        land: result.land,
        warehouse: result.warehouse,
        missions: result.missions,
        creditedQuantity: result.creditedQuantity,
      };
    },
  });
}
