/** Off unless set explicitly in a server deployment that has passed every harvest path. */
export function additiveFarmHarvestEnabled() {
  return process.env.FARM_V2_ADDITIVE_HARVEST_ENABLED === "1";
}

/** Offline batches know the boundary independently of the growth deployment. */
export function additiveFarmHarvestCutoverMs(): number | undefined {
  if (!additiveFarmHarvestEnabled()) return undefined;
  const raw=process.env.FARM_V2_ADDITIVE_HARVEST_FROM_MS ?? "";
  if (!/^[1-9][0-9]{11,15}$/.test(raw)) return undefined;
  const at=Number(raw);
  return Number.isSafeInteger(at) ? at : undefined;
}
