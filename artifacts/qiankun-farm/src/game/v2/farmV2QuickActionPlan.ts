import { getSeedPack } from "./canonicalEconomyData";
import { getFarmV2Land, type FarmLandId } from "./canonicalLandData";
import { settleLandMaturity, type FarmLandEntity } from "./landRuntime";
import type { FarmWarehouse } from "./warehouseRuntime";

export const FARM_V2_QUICK_ACTION_GATES = {
  harvest: 3,
  sow: 4,
  "harvest-sow": 5,
  smart: 6,
} as const;

export type FarmV2QuickAction = keyof typeof FARM_V2_QUICK_ACTION_GATES;

export function planFarmV2QuickAction(
  action: FarmV2QuickAction,
  lands: readonly FarmLandEntity[],
  seeds: FarmWarehouse["seeds"],
  now: number,
  sowOnly = false,
) {
  const gate = FARM_V2_QUICK_ACTION_GATES[action];
  if (!lands.some(land => land.landId === gate && land.accessActive && land.lifecycle !== "LOCKED")) {
    throw new Error("FARM_QUICK_ACTION_LOCKED");
  }

  const harvest: FarmLandId[] = [];
  const sow: FarmLandId[] = [];
  const purchases: {landId: FarmLandId; packs: number; seedsAdded: number; cost: number}[] = [];
  for (const original of [...lands].sort((a, b) => a.landId - b.landId)) {
    if (!original.accessActive) continue;
    const {landId, lifecycle} = settleLandMaturity(original, now);
    const willHarvest = !sowOnly && action !== "sow" && lifecycle === "MATURE";
    if (willHarvest) harvest.push(landId);
    if (action === "harvest" || (!willHarvest && lifecycle !== "EMPTY")) continue;

    const available = seeds[landId];
    if (!Number.isSafeInteger(available) || available < 0) {
      throw new Error("INVALID_FARM_SEED_INVENTORY");
    }
    const missing = getFarmV2Land(landId).capacity - available;
    if (missing <= 0) {
      sow.push(landId);
    } else if (action === "smart") {
      const pack = getSeedPack(landId);
      if (!pack.purchasable) continue;
      const packs = Math.ceil(missing / pack.quantity);
      purchases.push({landId, packs, seedsAdded: pack.quantity * packs, cost: pack.price * packs});
    }
  }
  return {harvest, sow, purchases};
}
