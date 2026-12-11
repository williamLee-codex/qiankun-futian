import { sql } from "drizzle-orm";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { assertOwnerAssetsFree } from "./farm-v2-reservation-guard";

const identifier = /^[A-Za-z0-9._:-]{1,120}$/;

export function validFarmMysticPotId(value: unknown): value is string {
  return typeof value === "string" && identifier.test(value);
}

export const farmPlanterUpgradeItems = ["yellow_upgrade", "mystic_upgrade", "earth_upgrade"] as const;
export type FarmPlanterUpgradeItem = (typeof farmPlanterUpgradeItems)[number];

export function validFarmPlanterUpgradeItem(value: unknown): value is FarmPlanterUpgradeItem {
  return farmPlanterUpgradeItems.some(item => item === value);
}

export function useFarmV2MysticPotUpgrade(input: { userId: string; requestId: string; potId: string }) {
  return useFarmV2PlanterUpgrade({ ...input, itemId: "mystic_upgrade", legacy: true });
}

export function useFarmV2PlanterUpgrade({ userId, requestId, potId, itemId, legacy = false }: {
  userId: string;
  requestId: string;
  potId: string;
  itemId: FarmPlanterUpgradeItem;
  legacy?: boolean;
}) {
  if (!validFarmMysticPotId(potId) || !validFarmPlanterUpgradeItem(itemId) || (legacy && itemId !== "mystic_upgrade")) throw new Error("INVALID_FARM_MYSTIC_POT_UPGRADE");
  return runFarmV2IdempotentMutation({
    userId,
    requestId,
    action: "WORKSHOP:" + itemId + ":" + potId,
    execute: async (tx) => {
      // Include legacy workshop reservations whose recovery compares the
      // whole workshop snapshot, even when their individual buckets differ.
      await assertOwnerAssetsFree(tx as never,userId,requestId,"WORKSHOP_RECOVERY_REQUIRED");
      const query = await tx.execute(legacy
        ? sql`select farm_v2_rewards.upgrade_mystic_pot(${userId},${requestId},${potId}) as result`
        : sql`select farm_v2_rewards.upgrade_planter_pot(${userId},${requestId},${potId},${itemId}) as result`);
      const tiers = { yellow_upgrade: ["黃", "玄"], mystic_upgrade: ["玄", "地"], earth_upgrade: ["地", "天"] } as const;
      const result = (query.rows[0] as { result?: { successful: true; potId: string; species: number; itemId?: FarmPlanterUpgradeItem; fromGrade?: string; toGrade?: string } } | undefined)?.result;
      if (!result?.successful || result.potId !== potId || !Number.isInteger(result.species) || result.species < 1 || result.species > 6 ||
          (!legacy && (result.itemId !== itemId || result.fromGrade !== tiers[itemId][0] || result.toGrade !== tiers[itemId][1]))) {
        throw new Error("FARM_MYSTIC_POT_UPGRADE_NOT_CONFIRMED");
      }
      return result;
    },
  });
}
