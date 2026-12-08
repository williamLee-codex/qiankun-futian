import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import { depositHarvest, type FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
type FarmTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function redeemArmedDouble(tx: FarmTransaction, input: {
  actorId: string; requestId: string; ownerId?: string; landId: FarmLandId; warehouse: FarmWarehouse;
}) {
  if (process.env.FARM_V2_TALISMAN_ENABLED !== "1") return { warehouse: input.warehouse, bonus: 0 };
  const ownerId = input.ownerId ?? input.actorId;
  const outcome = await tx.execute(sql`select farm_v2_rewards.finish_double_harvest(${input.actorId},${input.requestId},${ownerId},${input.landId}) as bonus`);
  const bonus = (outcome.rows[0] as { bonus: number } | undefined)?.bonus;
  if (!Number.isSafeInteger(bonus) || bonus! < 0) throw new Error("INVALID_FARM_HARVEST_BONUS");
  return { warehouse: bonus ? depositHarvest(input.warehouse, input.landId, bonus) : input.warehouse, bonus: bonus ?? 0 };
}
