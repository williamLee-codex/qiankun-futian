import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import {
  createFarmerEffectSchedule, type FarmerGrowthTimeline,
} from "../../../qiankun-farm/src/game/v2/farmerGrowthSchedule";

type FarmTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Only run under the already locked Farm actor. No HTTP exposure of the history. */
export async function readFarmerEffectsAt(
  tx: FarmTransaction, userId: string, sinceMs: number, now: number, harvestCutoverMs?: number,
) {
  const growthEnabled = process.env.FARM_V2_PLANTER_GROWTH_ENABLED === "1";
  if (!growthEnabled && harvestCutoverMs === undefined) return undefined;
  const permission = await tx.execute(sql`select coalesce(
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)'),'EXECUTE'),
    false) as allowed`);
  if (permission.rows[0]?.allowed !== true) return undefined;
  const response = await tx.execute(sql`select farm_v2_rewards.read_farmer_growth_history(
    ${userId},${sinceMs}::bigint,${now}::bigint) as timeline`);
  const record = response.rows[0]?.timeline;
  if (record == null) return undefined;
  if (typeof record !== "object" || Array.isArray(record) || !("baseline" in record) || !("events" in record)) {
    throw new Error("INVALID_FARMER_GROWTH_HISTORY");
  }
  const effects=createFarmerEffectSchedule(record as FarmerGrowthTimeline);
  return {...effects,growthAt:growthEnabled?effects.growthAt:undefined};
}
