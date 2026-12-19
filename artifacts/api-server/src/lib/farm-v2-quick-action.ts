import { readFarmHarvestEnrollment } from "./farm-v2-harvest-carry-policy";
import { releasedCurrentSowWaiver } from "./farm-v2-farmer-released-spirit";
import { and, eq } from "drizzle-orm";
import { farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import { executeOwnerHarvestTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { executeOwnerHarvest0051 } from "../../../qiankun-farm/src/game/v2/ownerHarvest0051";
import { coordinateQuickFarmV2Harvest0051 } from "./farm-v2-quick-harvest-0051";
import { manualHarvest0051Inputs } from "./farm-v2-harvest-input-0051";
import { attachRankEarnings, readPublicFarmReceipt, settledHarvestRank, writeFarmReceipt } from "./farm-v2-rank-receipt";
import { planFarmV2QuickAction, type FarmV2QuickAction } from "../../../qiankun-farm/src/game/v2/farmV2QuickActionPlan";
import { executeLinlangSowTransaction } from "./farm-v2-linlang-growth";
import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import type { MissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { localCoinsEnabled, postLocalCoin } from "./farm-v2-local-coins";
import { farmV2LandEntityToPersistence, farmV2LandRowToEntity } from "./farm-v2-mappers";

type Input = {
  userId: string;
  requestId: string;
  launchToken: string;
  action: FarmV2QuickAction;
  // Missing starts smart work, null declines purchases, a string accepts an exact quote.
  approval?: string | null;
  now?: Date;
};

type QuickActionResponse = {
  harvested: readonly FarmLandId[];
  sown: FarmLandId[];
  confirmation: {quote:string; purchases: ReturnType<typeof planFarmV2QuickAction>["purchases"]} | null;
  harvestCarry?: Awaited<ReturnType<typeof coordinateQuickFarmV2Harvest0051>>["harvestCarry"];
};

export async function runFarmV2QuickAction(input: Input): Promise<QuickActionResponse> {
  const timestamp = input.now ?? new Date();
  const now = timestamp.getTime();
  const restoredHarvest = process.env.FARM_V2_QUICK_HARVEST_0051 === "1";
  return runFarmV2IdempotentMutation<QuickActionResponse>({
    userId: input.userId,
    requestId: input.requestId,
    action: `QUICK:${input.action}:${input.approval === null ? "skip" : input.approval ?? "start"}`,
    receiptProtocol: {
      encode: restoredHarvest ? writeFarmReceipt : async (result) => result,
      decode: readPublicFarmReceipt,
    },
    execute: async (tx) => {
      const [player] = await tx.select().from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId)).for("update").limit(1);
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      if (!player.firstFarmEnteredAt) throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
      const rows = await tx.select().from(farmV2LandTable)
        .where(eq(farmV2LandTable.userId, input.userId)).orderBy(farmV2LandTable.landId).for("update");
      let lands = new Map(rows.map(row => {
        const entity = farmV2LandRowToEntity(row);
        return [entity.landId, entity] as const;
      }));

      let warehouse = player.warehouseState as FarmWarehouse & Parameters<typeof manualHarvest0051Inputs>[1]["warehouse"];
      let missions = player.missionState as MissionState;
      const plan = planFarmV2QuickAction(input.action, [...lands.values()], warehouse.seeds, now, input.approval !== undefined);
      const quote = plan.purchases.map(entry => `${entry.landId}:${entry.packs}`).join(",");
      const awaitingApproval = input.action === "smart" && input.approval === undefined && quote !== "";
      let changed = new Set<FarmLandId>();
      let recovered: Awaited<ReturnType<typeof coordinateQuickFarmV2Harvest0051<
        ReturnType<typeof farmV2LandRowToEntity>, MissionState, ReturnType<typeof settledHarvestRank>
      >>> | undefined;
      if (restoredHarvest) {
        recovered = await coordinateQuickFarmV2Harvest0051(tx, {
          userId: input.userId, requestId: input.requestId, harvest: plan.harvest,
          lands, warehouse, missions, firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(), now,
        }, {
          readFixedYield: async () => (await manualHarvest0051Inputs(tx, {
            userId: input.userId, landId: 1, petState: player.petState,
            lastReconciled: player.effectivePaidCrystals, now: timestamp, warehouse, plantedAt: null,
          })).fixedSpiritYieldPercent,
          settle: executeOwnerHarvest0051,
          settledRank: (event) => settledHarvestRank(event.userId, event.requestId, event.occurredAt,
            event.part, event.landId, event.creditedQuantity, event.newcomerExtraQuantity),
        }, process.env);
        ({lands, warehouse, missions, changed} = recovered);
      } else for (const landId of plan.harvest) {
        const result = executeOwnerHarvestTransaction({
          state: {land: lands.get(landId)!, warehouse, missions},
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
          now,
        });
        lands.set(landId, result.land);
        warehouse = result.warehouse;
        missions = result.missions;
        changed.add(landId);
      }

      const sow = awaitingApproval ? [] : [...plan.sow];
      if (typeof input.approval === "string") {
        if (input.approval !== quote || !quote) throw new Error("FARM_QUICK_QUOTE_CHANGED");
        if (!localCoinsEnabled()) throw new Error("FARM_QUICK_PURCHASE_UNAVAILABLE");
        await postLocalCoin(tx, {
          userId: input.userId, requestId: input.requestId, launchToken: input.launchToken,
          amount: plan.purchases.reduce((sum, purchase) => sum + purchase.cost, 0),
          currency: "coin", direction: "debit", reason: "farm_seed_purchase",
          referenceId: `quick:${quote}`, referenceType: "farm_seed_pack",
        });
        const seeds = { ...warehouse.seeds };
        for (const purchase of plan.purchases) {
          seeds[purchase.landId] += purchase.seedsAdded;
          sow.push(purchase.landId);
        }
        warehouse = { ...warehouse, seeds };
      }

      const additiveHarvest=sow.length>0 && await readFarmHarvestEnrollment(tx,now)!==undefined;
      const waiveSeedDebit=sow.length>0 ? releasedCurrentSowWaiver({
        petState:player.petState,effectivePaidCrystals:player.effectivePaidCrystals,now,
      }) : undefined;
      for (const landId of sow.sort((a, b) => a - b)) {
        const result = executeLinlangSowTransaction({
          state: {land: lands.get(landId)!, warehouse, missions},
          lockLinlangYield: true, additiveHarvest, waiveSeedDebit,
          now,
          display: process.env.FARM_V2_LINLANG_DISPLAY_ENABLED,
          growth: process.env.FARM_V2_LINLANG_GROWTH_BONUS_ENABLED,
        });
        lands.set(landId, result.land);
        warehouse = result.warehouse;
        missions = result.missions;
        changed.add(landId);
      }

      for (const row of rows) {
        const land = lands.get(row.landId as FarmLandId);
        if (!land || !changed.has(land.landId)) continue;
        const updated = await tx.update(farmV2LandTable)
          .set({...farmV2LandEntityToPersistence(land), version: row.version + 1})
          .where(and(
            eq(farmV2LandTable.userId, input.userId),
            eq(farmV2LandTable.landId, row.landId),
            eq(farmV2LandTable.version, row.version),
          )).returning({ version: farmV2LandTable.version });
        if (updated.length !== 1) throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");
      }
      if (changed.size) {
        await tx.update(farmV2PlayerStateTable).set({warehouseState: warehouse, missionState: missions, updatedAt: timestamp})
          .where(eq(farmV2PlayerStateTable.userId, input.userId));
      }
      const response = {
        harvested: plan.harvest,
        sown: sow,
        confirmation: awaitingApproval ? {quote, purchases: plan.purchases} : null,
        ...(recovered?.harvestCarry.length ? {harvestCarry: recovered.harvestCarry} : {}),
      };
      return recovered ? attachRankEarnings(response, recovered.rankings) : response;
    },
  });
}
