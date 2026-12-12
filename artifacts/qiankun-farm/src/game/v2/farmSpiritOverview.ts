import type { FarmLandId } from "./canonicalLandData";
import type { FarmPetId } from "./petRuntime";

const pets = ["尋星犬","辟邪狻猊","噬時諦聽","乾坤麒麟"] as const;
export type FarmSpiritOverview = {
  active: { id: FarmPetId; untilMs: number } | null;
  fixedYieldEnabled: boolean;
  revisedChanceEnabled?: boolean;
  owned?: readonly FarmPetId[];
  borrowProtectionPercent?: 0 | 30;
  fields: readonly { id: FarmLandId; percent: 10 | 15; estimate: number | null; cropAt: number | null }[];
};
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const spiritRate = (id: FarmPetId | undefined) => id === "尋星犬" ? 10 : id === "乾坤麒麟" ? 15 : 0;
export function parseFarmSpiritOverview(value: unknown): FarmSpiritOverview | null {
  const s = value as FarmSpiritOverview | null;
  if (!s || typeof s !== "object" || typeof s.fixedYieldEnabled !== "boolean" || !Array.isArray(s.fields)) return null;
  if (s.revisedChanceEnabled !== undefined && typeof s.revisedChanceEnabled !== "boolean") return null;
  if (s.active !== null && (!s.active || !pets.includes(s.active.id) || !nonnegative(s.active.untilMs))) return null;
  if (s.owned !== undefined && (!Array.isArray(s.owned) || new Set(s.owned).size !== s.owned.length ||
      s.owned.some(id => !pets.includes(id)) || (s.active && !s.owned.includes(s.active.id)))) return null;
  if (s.borrowProtectionPercent !== undefined && s.borrowProtectionPercent !== 0 &&
      (s.borrowProtectionPercent !== 30 || s.active?.id !== "辟邪狻猊")) return null;
  const rate = s.fixedYieldEnabled ? spiritRate(s.active?.id) : 0;
  const ids = new Set<number>();
  for (const field of s.fields) {
    if (!field || !nonnegative(field.id) || field.id < 1 || field.id > 5 || ids.has(field.id) ||
        !rate || field.percent !== rate || (field.estimate !== null && !nonnegative(field.estimate)) ||
        (field.cropAt !== null && !nonnegative(field.cropAt)) ||
        (field.estimate !== null && field.cropAt === null)) return null;
    ids.add(field.id);
  }
  return s;
}
export function activeFarmSpirit(s: FarmSpiritOverview | null | undefined, now: number) {
  return s && s.active && s.active.untilMs > now ? s.active : null;
}

type FarmSpiritPresence = {
  owned: string[];
  activePetId: string | null;
  activeUntil: number | null;
};

/** A verified rest state is authoritative even when a legacy snapshot still shows an active pet. */
export function resolveFarmSpiritPresence(
  legacy: FarmSpiritPresence | undefined,
  overview: FarmSpiritOverview | null | undefined,
): FarmSpiritPresence | undefined {
  if (!overview) return legacy;
  return {
    owned: [...(overview.owned ?? legacy?.owned ?? [])],
    activePetId: overview.active?.id ?? null,
    activeUntil: overview.active?.untilMs ?? null,
  };
}

export function confirmedFarmSpiritBorrowProtection(
  overview: FarmSpiritOverview | null | undefined,
  now: number,
) {
  return activeFarmSpirit(overview, now)?.id === "辟邪狻猊" &&
    overview?.borrowProtectionPercent === 30 ? 30 : 0;
}
