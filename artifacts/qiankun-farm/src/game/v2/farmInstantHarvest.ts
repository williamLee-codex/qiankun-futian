import type { FarmLandEntity } from "./landRuntime";

export const INSTANT_HARVEST_WINDOW_MS = 4 * 60 * 60 * 1000;

export function planFarmInstantHarvest(land: FarmLandEntity, now: number, databaseRemainingMs?: number) {
  if (!land.accessActive || land.lifecycle !== "GROWING" ||
      !Number.isSafeInteger(land.plantedQuantity) || land.plantedQuantity <= 0 ||
      land.plantedAt === null || land.maturesAt === null) return null;
  const remaining = databaseRemainingMs ?? (land.maturesAt - now);
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  return remaining <= INSTANT_HARVEST_WINDOW_MS
    ? {kind:"harvest" as const}
    : {kind:"accelerate" as const, maturesAt:land.maturesAt-INSTANT_HARVEST_WINDOW_MS};
}
