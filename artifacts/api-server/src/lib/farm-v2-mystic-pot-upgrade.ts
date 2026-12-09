import { sql } from "drizzle-orm";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import { assertOwnerAssetsFree } from "./farm-v2-reservation-guard";

const identifier = /^[A-Za-z0-9._:-]{1,120}$/;

export function validFarmMysticPotId(value: unknown): value is string {
  return typeof value === "string" && identifier.test(value);
}

export function useFarmV2MysticPotUpgrade({ userId, requestId, potId }: {
  userId: string;
  requestId: string;
  potId: string;
}) {
  if (!validFarmMysticPotId(potId)) throw new Error("INVALID_FARM_MYSTIC_POT_UPGRADE");
  return runFarmV2IdempotentMutation({
    userId,
    requestId,
    action: "WORKSHOP:mystic_upgrade:" + potId,
    execute: async (tx) => {
      // Include legacy workshop reservations whose recovery compares the
      // whole workshop snapshot, even when their individual buckets differ.
      await assertOwnerAssetsFree(tx as never,userId,requestId,"WORKSHOP_RECOVERY_REQUIRED");
      const query = await tx.execute(sql`select farm_v2_rewards.upgrade_mystic_pot(${userId},${requestId},${potId}) as result`);
      const result = (query.rows[0] as { result?: { successful: true; potId: string; species: number } } | undefined)?.result;
      if (!result?.successful || result.potId !== potId || !Number.isInteger(result.species) || result.species < 1 || result.species > 6) {
        throw new Error("FARM_MYSTIC_POT_UPGRADE_NOT_CONFIRMED");
      }
      return result;
    },
  });
}
