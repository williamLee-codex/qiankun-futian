import type { FarmSpiritOverview } from "../../../qiankun-farm/src/game/v2/farmSpiritOverview";
import { spiritRate } from "../../../qiankun-farm/src/game/v2/farmSpiritOverview";
import { reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { FARM_V2_LANDS } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import { creditFarmHarvestCarry } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import type { FarmLandEntity } from "../../../qiankun-farm/src/game/v2/landRuntime";
import type { FarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { additiveFarmHarvestEnabled } from "./farm-v2-harvest-policy";

/** Read-only projection; never returns or persists the simulated warehouse. */
export function farmV2SpiritOverview(input: {
  petState: unknown; qualification: number; now: number; warehouse: FarmWarehouse;
  lands: readonly FarmLandEntity[]; firstFarmEnteredAt: number | null;
}): FarmSpiritOverview {
  const enabled = process.env.FARM_V2_SPIRIT_YIELD_ENABLED === "1" && additiveFarmHarvestEnabled();
  const raw = input.petState as {owned?: unknown} | null;
  const snapshot = Array.isArray(raw?.owned)
    ? reconcileMilestonePets({state:decodeFarmPetState(raw),effectivePaidCrystals:input.qualification,now:input.now})
    : null;
  const id = snapshot?.activePetId;
  const untilMs = snapshot?.activeUntil;
  const active = id && snapshot?.owned.has(id) && typeof untilMs === "number" && Number.isSafeInteger(untilMs) && untilMs > input.now
    ? {id,untilMs} : null;
  const percent = enabled ? spiritRate(active?.id) : 0;
  if (percent === 0) return {active,fixedYieldEnabled:enabled,fields:[]};
  return {
    active,fixedYieldEnabled:enabled,
    fields:FARM_V2_LANDS.slice(0,5).map(land => {
      const stored = input.lands.find(row => row.landId === land.id);
      let estimate: number | null = null;
      // Legacy plantings do not use this formula. Do not invent a current-batch value.
      if (stored?.plantedAt != null && input.warehouse.harvestSettlementV1?.batchByLand?.[land.id]?.plantedAt === stored.plantedAt) {
        try {
          estimate = creditFarmHarvestCarry({
            warehouse:input.warehouse,land:stored,rawQuantity:land.capacity,
            harvestedAt:input.now,firstFarmEnteredAt:input.firstFarmEnteredAt,spiritHarvestPercent:percent,
          })?.creditedQuantity ?? null;
        } catch { /* Invalid or unavailable carry is not proof of a numeric estimate. */ }
      }
      return {id:land.id,percent,estimate,cropAt:stored?.plantedAt ?? null};
    }),
  };
}
