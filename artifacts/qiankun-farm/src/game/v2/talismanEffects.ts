import { executeOwnerHarvestTransaction, type FarmActionState } from "./farmActionTransactions";
import { depositHarvest } from "./warehouseRuntime";

export type FarmHarvestTalisman = "instant_harvest" | "double_harvest";
export type FarmTalisman = FarmHarvestTalisman | "farm_protection_1h";

export function executeTalismanHarvest(input: {
  state: FarmActionState;
  firstFarmEnteredAt: number;
  now: number;
  kind: FarmHarvestTalisman;
}) {
  const { state, kind } = input;
  const land = state.land;
  if (!land.accessActive || !Number.isSafeInteger(land.plantedQuantity) || land.plantedQuantity <= 0) {
    throw new Error("LAND_NOT_HARVESTABLE");
  }
  if (kind === "instant_harvest") {
    if (land.lifecycle !== "GROWING" && land.lifecycle !== "MATURE") throw new Error("LAND_NOT_HARVESTABLE");
    return executeOwnerHarvestTransaction({ ...input, state: { ...state, land: { ...land, lifecycle: "MATURE" } } });
  }
  const result = executeOwnerHarvestTransaction(input);
  // Add the original crop quantity once, outside all ordinary yield bonuses.
  return {
    ...result,
    creditedQuantity: result.creditedQuantity + land.plantedQuantity,
    warehouse: depositHarvest(result.warehouse, land.landId, land.plantedQuantity),
  };
}

export function nextFarmProtectionExpiry(now: number, existing: number | null): number {
  return Math.max(now, existing ?? now) + 3_600_000;
}
