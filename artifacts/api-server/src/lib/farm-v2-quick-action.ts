import { verifiedFarmSpiritYieldPercent } from "./farm-v2-spirit-yield";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import type { HarvestCarry } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { additiveFarmHarvestEnabled } from "./farm-v2-harvest-policy";
import { redeemArmedDouble } from "./farm-v2-active-talisman-effect";
import { and, eq } from "drizzle-orm";
import { farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import { executeOwnerHarvestTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { readFarmFriendBonusInTransaction } from "./farm-v2-friend-bonus";
import { executeAuthenticatedFarmV2Sow } from "./farm-v2-sow-policy";
import { planFarmV2QuickAction, type FarmV2QuickAction } from "../../../qiankun-farm/src/game/v2/farmV2QuickActionPlan";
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

export async function runFarmV2QuickAction(input: Input) {
  const timestamp = input.now ?? new Date();
  const now = timestamp.getTime();
  return runFarmV2IdempotentMutation({
    userId: input.userId,
    requestId: input.requestId,
    action: `QUICK:${input.action}:${input.approval === null ? "skip" : input.approval ?? "start"}`,
    execute: async (tx) => {
      const [player] = await tx.select().from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId)).for("update").limit(1);
      if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      if (!player.firstFarmEnteredAt) throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
      const rows = await tx.select().from(farmV2LandTable)
        .where(eq(farmV2LandTable.userId, input.userId)).orderBy(farmV2LandTable.landId).for("update");
      const lands = new Map(rows.map(row => {
        const entity = farmV2LandRowToEntity(row);
        return [entity.landId, entity] as const;
      }));

      let warehouse = player.warehouseState as FarmWarehouse;
      let missions = player.missionState as MissionState;
      const plan = planFarmV2QuickAction(input.action, [...lands.values()], warehouse.seeds, now, input.approval !== undefined);
      const quote = plan.purchases.map(entry => `${entry.landId}:${entry.packs}`).join(",");
      const awaitingApproval = input.action === "smart" && input.approval === undefined && quote !== "";
      const changed = new Set<FarmLandId>();
      const harvestCarry: HarvestCarry[] = [];
      for (const landId of plan.harvest) {
        const result = executeOwnerHarvestTransaction({
          state: {land: lands.get(landId)!, warehouse, missions},
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
          now,
          additiveHarvest: additiveFarmHarvestEnabled(),
          spiritHarvestPercent:verifiedFarmSpiritYieldPercent(player.petState,farmAuthorityContext.getStore()?.qualification??player.effectivePaidCrystals,landId,now),
        });
        lands.set(landId, result.land);
        const doubled = await redeemArmedDouble(tx, {actorId: input.userId, requestId: input.requestId, landId, warehouse: result.warehouse});
        warehouse = doubled.warehouse;
        if (result.harvestCarry) harvestCarry.push({...result.harvestCarry,creditedQuantity:result.creditedQuantity+doubled.bonus});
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

      const friendshipPercent = sow.length ? (await readFarmFriendBonusInTransaction(tx, input.userId))?.percent : undefined;
      for (const landId of sow.sort((a, b) => a - b)) {
        const result = executeAuthenticatedFarmV2Sow({state: {land: lands.get(landId)!, warehouse, missions}, now, friendshipPercent});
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
      return {
        harvested: plan.harvest,
        ...(harvestCarry.length ? {harvestCarry} : {}),
        sown: sow,
        confirmation: awaitingApproval ? {quote, purchases: plan.purchases} : null,
      };
    },
  });
}
