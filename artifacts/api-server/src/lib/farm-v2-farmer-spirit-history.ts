import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { createFarmerSpiritSchedule } from "../../../qiankun-farm/src/game/v2/farmerSpiritSchedule";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Call only inside the already-locked Farm actor's settlement. */
export async function readFarmerSpiritAt(tx: Tx, userId: string, sinceMs: number, untilMs: number) {
  if (process.env.FARM_V2_SPIRIT_YIELD_ENABLED !== "1") return undefined;
  const capability = await tx.execute(sql`select coalesce(has_function_privilege(
    current_user,to_regprocedure('farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint)'),'EXECUTE'),false) as available`);
  if (capability.rows[0]?.available !== true) return undefined;
  const data = await tx.execute(sql`select farm_v2_rewards.read_farmer_spirit_history(
    ${userId},${sinceMs}::bigint,${untilMs}::bigint) as timeline`);
  return createFarmerSpiritSchedule(data.rows[0]?.timeline);
}
