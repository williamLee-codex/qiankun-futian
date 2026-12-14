import { FARM_V2_LANDS, growthDurationMs } from "./canonicalLandData";
import { getFormationDefinition } from "./formationCatalog";
import { formationBonuses, applyGrowthSpeed, applyHarvestYield } from "./formationEffects";
import { applyNewbieHarvestMultiplier, isNewbieHarvestWindow } from "./timeRuntime";
import { BASE_FRIEND_CAPACITY } from "./potDisplayRuntime";
import { workshopPublicState, type WorkshopWarehouse } from "./workshopRuntime";
import type { Plot } from "../types";

const percent = ({numerator, denominator}: {numerator:number;denominator:number}) =>
  Math.round(100 * (numerator - denominator) / denominator);

export function farmFieldBonusSummary(
  warehouse: WorkshopWarehouse, plots: readonly Plot[], firstEntered: number | null | undefined, now: number,
) {
  const bonuses = formationBonuses(warehouse, now);
  const { state, lingyun, friendCapacity } = workshopPublicState(warehouse);
  const formation = getFormationDefinition(state.activeFormation);
  const activeFormation = formation && state.formations?.some(
    entry => entry.id === formation.id && (entry.expiresAt === null || entry.expiresAt > now),
  ) ? formation.name : null;
  const growth = percent(bonuses.growthSpeed);
  const harvest = percent(bonuses.harvestYield);
  const coin = percent(bonuses.coinReward);
  const newbie = isNewbieHarvestWindow(firstEntered ?? 0, now);
  return {
    activeFormation, growth, harvest, coin, newbie, lingyun,
    extraFriends: friendCapacity - BASE_FRIEND_CAPACITY,
    rows: FARM_V2_LANDS.map(land => {
      const plot = plots.find(item => item.id + 1 === land.id);
      const baseMs = growthDurationMs(land.id);
      const baseYield = land.capacity;
      const nextMs = applyGrowthSpeed(baseMs, bonuses);
      const recordedMs = plot?.plantedAt != null && plot.growthEndTime != null
        ? Math.max(0, plot.growthEndTime - plot.plantedAt) : null;
      return {
        id: land.id, name: land.landName, unlocked: Boolean(plot?.unlocked), baseMs, nextMs, recordedMs,
        baseYield, currentYield: applyNewbieHarvestMultiplier(applyHarvestYield(baseYield, bonuses), firstEntered ?? 0, now),
      };
    }),
  };
}

export function farmGrowthSpeedTotal(
  rows: readonly { id: number; baseMs: number; nextMs: number; carry?: {
    readonly nextMs?: number; readonly nonNewbie?: { readonly growth: number };
  } }[],
  useServerRates: boolean,
  fallbackGrowth: number | null,
): {lines: readonly string[]; detail: string} {
  const unavailable = {lines: ["—"], detail: "—"};
  if (!useServerRates) {
    return fallbackGrowth === null ? unavailable : {lines: [`+${fallbackGrowth}%`], detail: `+${fallbackGrowth}%`};
  }
  if (rows.length !== FARM_V2_LANDS.length) return unavailable;
  const runs: {start:number;end:number;rate:number}[] = [];
  for (const row of rows) {
    const rate = row.carry?.nonNewbie?.growth;
    // Show precisely the server percentage used for the time in the same row.
    // Do not derive a rounded percentage by dividing human-readable times.
    if (rate === undefined || !Number.isSafeInteger(rate) || rate < 0 ||
        row.carry?.nextMs !== row.nextMs ||
        Math.ceil(row.baseMs * 100 / (100 + rate)) !== row.nextMs) return unavailable;
    const last = runs.at(-1);
    if (last?.rate === rate && last.end + 1 === row.id) last.end = row.id;
    else runs.push({start:row.id,end:row.id,rate});
  }
  const rates = [...new Set(runs.map(run=>run.rate))];
  if (rates.length === 1) return {lines:[`+${rates[0]}%`],detail:`+${rates[0]}%`};
  const field = ({start,end}:typeof runs[number]) => start === end ? String(start) : `${start}～${end}`;
  const detail = runs.map(run=>`${field(run)}田 +${run.rate}%`).join("；");
  const lines = runs.length <= 2
    ? runs.map(run=>`${field(run)} +${run.rate}%`)
    : [`+${Math.min(...rates)}%～+${Math.max(...rates)}%`];
  return {lines,detail};
}
