import type { FarmLandId } from "./canonicalLandData";

type Spirit = Readonly<{ pet: "尋星犬" | "乾坤麒麟"; untilMs: number }>;
type Event = Readonly<{ atMs: number; spirit: Spirit | null }>;
export type FarmerSpiritHarvestAt = (landId: FarmLandId, harvestedAt: number) => 0 | 10 | 15 | undefined;
type Timeline = Readonly<{ activeFromMs: number; baseline: Spirit | null; events: readonly Event[] }>;

const ms = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const spirit = (value: unknown): value is Spirit | null => {
  if (value === null) return true;
  const row = value as Partial<Spirit> | null;
  return row !== null && typeof row === "object" &&
    (row.pet === "尋星犬" || row.pet === "乾坤麒麟") && ms(row.untilMs);
};

/** No timeline means no verified historic spirit effect. Never infer from the login state. */
function createHistoricSpiritAt(value: unknown): ((at: number) => Spirit | null | undefined) | undefined {
  const t = value as Timeline | null;
  if (!t || !ms(t.activeFromMs) || !spirit(t.baseline) || !Array.isArray(t.events)) return undefined;
  let prior = t.activeFromMs;
  for (const e of t.events) {
    if (!e || !ms(e.atMs) || e.atMs < prior || !spirit(e.spirit)) return undefined;
    prior = e.atMs;
  }
  return (harvestedAt) => {
    if (!ms(harvestedAt) || harvestedAt < t.activeFromMs) return undefined;
    let lo = 0;
    let hi = t.events.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (t.events[mid].atMs <= harvestedAt) lo = mid + 1;
      else hi = mid;
    }
    const current = lo > 0 ? t.events[lo - 1].spirit : t.baseline;
    if (!current || current.untilMs <= harvestedAt) return null;
    return current;
  };
}
export function createFarmerSpiritEffects(value: unknown) {
  const spiritAt = createHistoricSpiritAt(value);
  if (!spiritAt) return undefined;
  const fixedYieldAt: FarmerSpiritHarvestAt = (land, at) => {
    const current = spiritAt(at);
    if (current === undefined) return undefined;
    if (land < 1 || land > 5 || current === null) return 0;
    return current.pet === "尋星犬" ? 10 : 15;
  };
  return {fixedYieldAt, dogSeedEligibleAt:(at:number) => spiritAt(at)?.pet==="尋星犬"};
}

export function createFarmerSpiritSchedule(value: unknown): FarmerSpiritHarvestAt | undefined {
  return createFarmerSpiritEffects(value)?.fixedYieldAt;
}
