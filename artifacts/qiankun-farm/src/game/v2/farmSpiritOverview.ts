import type { FarmLandId } from "./canonicalLandData";
import type { FarmPetId } from "./petRuntime";

const pets = ["尋星犬","辟邪狻猊","噬時諦聽","乾坤麒麟"] as const;
export type FarmSpiritOverview = {
  active: { id: FarmPetId; untilMs: number } | null;
  fixedYieldEnabled: boolean;
  fields: readonly { id: FarmLandId; percent: 10 | 15; estimate: number | null; cropAt: number | null }[];
};
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const spiritRate = (id: FarmPetId | undefined) => id === "尋星犬" ? 10 : id === "乾坤麒麟" ? 15 : 0;
export function parseFarmSpiritOverview(value: unknown): FarmSpiritOverview | null {
  const s = value as FarmSpiritOverview | null;
  if (!s || typeof s !== "object" || typeof s.fixedYieldEnabled !== "boolean" || !Array.isArray(s.fields)) return null;
  if (s.active !== null && (!s.active || !pets.includes(s.active.id) || !nonnegative(s.active.untilMs))) return null;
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
