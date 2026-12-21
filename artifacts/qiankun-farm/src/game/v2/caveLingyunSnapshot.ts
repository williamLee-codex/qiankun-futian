import { POT_GRADES, type PotGrade } from "./potRuntime";
import type { FarmLandId } from "./canonicalLandData";
import { LINLANG_ORDINARY_SLOT_LINGYUN } from "./linlangSeriesRules";

export const CAVE_LIGHT_LABELS = [
  "無特殊效果", "靈光Ⅰ", "靈光Ⅱ", "靈光Ⅲ", "靈光Ⅳ", "靈光Ⅴ・圓滿",
] as const;
const THRESHOLDS = [0, 20, 40, 60, 80, 100] as const;
export type CaveLingyunSnapshot = {
  total: number;
  lightTier: 0 | 1 | 2 | 3 | 4 | 5;
  displayed: { species: FarmLandId; grade: PotGrade | null; contribution: number }[];
  slots: { slot: number; threshold: number; unlocked: boolean }[];
  unlockedCount: number;
  nextRequired: number | null;
};

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>) : null;
const integerIn = (value: unknown, low: number, high: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= low && value <= high;

export function readCaveLingyunSnapshot(value: unknown): CaveLingyunSnapshot | null {
  const raw = object(value);
  if (!raw || !integerIn(raw.total, 0, Number.MAX_SAFE_INTEGER) || !integerIn(raw.lightTier, 0, 5) ||
      !integerIn(raw.unlockedCount, 1, 6) ||
      !(raw.nextRequired === null || integerIn(raw.nextRequired, 1, 20)) ||
      !Array.isArray(raw.displayed) || raw.displayed.length !== 6 ||
      !Array.isArray(raw.slots) || raw.slots.length !== 6)
    return null;
  const displayed: CaveLingyunSnapshot["displayed"] = [];
  const slots: CaveLingyunSnapshot["slots"] = [];
  for (const entry of raw.displayed) {
    const row = object(entry);
    if (!row || !integerIn(row.species, 1, 6) || !integerIn(row.contribution, 0, Number.MAX_SAFE_INTEGER) ||
      !(row.grade === null || POT_GRADES.includes(row.grade as PotGrade)) ||
      (row.grade === null && row.contribution !== 0) ||
      displayed.some((p) => p.species === row.species)) return null;
    displayed.push({ species: row.species as FarmLandId, grade: row.grade as PotGrade | null, contribution: row.contribution });
  }
  for (const entry of raw.slots) {
    const row = object(entry);
    if (!row || !integerIn(row.slot, 1, 6) || row.threshold !== THRESHOLDS[row.slot - 1] ||
      typeof row.unlocked !== "boolean" || slots.some((s) => s.slot === row.slot)) return null;
    slots.push({ slot: row.slot, threshold: row.threshold as number, unlocked: row.unlocked });
  }
  return {
    total: raw.total, lightTier: raw.lightTier as CaveLingyunSnapshot["lightTier"],
    displayed: displayed.sort((a, b) => a.species - b.species), slots: slots.sort((a, b) => a.slot - b.slot),
    unlockedCount: raw.unlockedCount, nextRequired: raw.nextRequired,
  };
}

/** Ordinary mutations may omit the optional read projection. Never preserve it across a changed display. */
export function resolveCaveLingyunSnapshot(input: {
  value: unknown;
  directRead: boolean;
  previous: CaveLingyunSnapshot | null;
  sameDisplay: boolean;
}) {
  return input.value === undefined && !input.directRead && input.sameDisplay
    ? input.previous
    : readCaveLingyunSnapshot(input.value);
}

/** An owner-only view based on the server-confirmed amount; the sixth slot keeps its existing contract. */
export function projectLinlangDisplaySlots(snapshot: CaveLingyunSnapshot | null, displayEnabled: boolean) {
  if (!snapshot || !displayEnabled) return snapshot;
  const slots = snapshot.slots.map(s => {
    const threshold = LINLANG_ORDINARY_SLOT_LINGYUN[s.slot - 1];
    return threshold === undefined ? s : { ...s, threshold, unlocked: snapshot.total >= threshold };
  });
  return { ...snapshot, slots, unlockedCount: slots.filter(s => s.unlocked).length };
}
