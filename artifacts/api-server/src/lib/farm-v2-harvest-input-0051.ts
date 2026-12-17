import { sql, type SQL } from "drizzle-orm";
import { createFarmPetState, reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { createFarmerSpiritSchedule } from "../../../qiankun-farm/src/game/v2/farmerSpiritSchedule";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { farmAuthorityContext } from "./farm-v2-authority-context";

type SpiritInput = { userId: string; petState: unknown; effectivePaidCrystals: number; now: number };
type Reader = { execute(query: SQL): Promise<{ rows: Record<string, unknown>[] }> };

// Reconstruct the exact released harvest projection. No changes to the ability
// rules or writes, and no benefit if current pet and historical evidence disagree.
export async function readCurrentFarmSpiritYield(reader: Reader, input: SpiritInput): Promise<0 | 10 | 15> {
  if (process.env.FARM_V2_FARMER_SPIRIT_HISTORY !== "1") return 0;
  const raw = input.petState as {owned?:unknown} | null;
  const state = reconcileMilestonePets({
    state: Array.isArray(raw?.owned) ? decodeFarmPetState(raw) : createFarmPetState(),
    effectivePaidCrystals: Number.isSafeInteger(input.effectivePaidCrystals) && input.effectivePaidCrystals >= 0 ? input.effectivePaidCrystals : 0,
    now: input.now,
  });
  const {activePetId,activeUntil} = state;
  if (!activePetId || !state.owned.has(activePetId) || !Number.isSafeInteger(activeUntil) || activeUntil! <= input.now) return 0;
  const expected = activePetId === "尋星犬" ? 10 : activePetId === "乾坤麒麟" ? 15 : 0;
  if (!expected || !Number.isSafeInteger(input.now) || input.now <= 0) return 0;
  return await readCommittedSpiritRate(reader,input) === expected ? expected : 0;
}

export async function readCommittedSpiritRate(reader:Reader,input:Pick<SpiritInput,"userId"|"now">) {
  if(!Number.isSafeInteger(input.now) || input.now<=0) return undefined;
  const capability = await reader.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'farm_v2_rewards' AND p.proname = 'read_farmer_spirit_history'
        AND pg_catalog.oidvectortypes(p.proargtypes) = 'text, bigint, bigint'
        AND pg_catalog.has_schema_privilege(current_user, n.oid, 'USAGE')
        AND pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE')
    ) AS available`);
  if (capability.rows[0]?.available !== true) return undefined;
  const verified = await reader.execute(sql`
    SELECT farm_v2_rewards.read_farmer_spirit_history(
      ${input.userId}, ${input.now}::bigint, ${input.now}::bigint) AS timeline`);
  const timeline = createFarmerSpiritSchedule(verified.rows[0]?.timeline);
  return timeline?.(1, input.now);
}

type StampedWarehouse = {harvestSettlementV1?: {batchByLand?: Partial<Record<number,{plantedAt: unknown} | null>>}};
export function isFarmHarvestBatchStamped(warehouse: StampedWarehouse, landId: number, plantedAt: number | null) {
  return plantedAt !== null && Number.isSafeInteger(plantedAt) &&
    warehouse.harvestSettlementV1?.batchByLand?.[landId]?.plantedAt === plantedAt;
}

export async function manualHarvest0051Inputs(reader: Reader, input: {
  userId: string; landId: number; petState: unknown; lastReconciled: number; now: Date;
  warehouse: StampedWarehouse; plantedAt: number | null;
}) {
  const authority = farmAuthorityContext.getStore();
  const fixedSpiritYieldPercent = input.landId <= 5 ? await readCurrentFarmSpiritYield(reader,{
    userId: input.userId,
    petState: input.petState,
    effectivePaidCrystals: authority?.userId === input.userId ? authority.qualification : input.lastReconciled,
    now: input.now.getTime(),
  }) : 0;
  return {fixedSpiritYieldPercent, additiveHarvest:isFarmHarvestBatchStamped(input.warehouse,input.landId,input.plantedAt)};
}
