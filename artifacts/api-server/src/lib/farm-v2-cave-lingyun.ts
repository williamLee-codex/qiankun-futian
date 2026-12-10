import { POT_GRADES, type PotGrade } from "../../../qiankun-farm/src/game/v2/potRuntime";
import { potDisplayBonus } from "../../../qiankun-farm/src/game/v2/potDisplayRuntime";

const speciesIds = [1, 2, 3, 4, 5, 6] as const;
const thresholds = [0, 20, 40, 60, 80, 100] as const;
type Species = (typeof speciesIds)[number];
export type CaveLingyunLightTier = 0 | 1 | 2 | 3 | 4 | 5;

export function caveLingyunLightTier(total: number): CaveLingyunLightTier {
  if (total >= 120) return 5;
  if (total >= 115) return 4;
  if (total >= 110) return 3;
  if (total >= 105) return 2;
  if (total >= 100) return 1;
  return 0;
}

function record(data: unknown): Record<string, unknown> | undefined {
  return data !== null && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : undefined;
}

/** Reads the authenticated player's already committed warehouse; never needs
 * another query, cache, bonus source or client-controlled values. */
export function computeCaveLingyun(warehouse: unknown) {
  const pots = record(record(warehouse)?.workshop)?.pots;
  const bySpecies = new Map<Species, PotGrade | null>();
  const idCounts = new Map<string, number>();
  if (Array.isArray(pots)) {
    for (const raw of pots) {
      const id=record(raw)?.id;
      if (typeof id === "string" && id.trim()) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
    for (const raw of pots) {
      const pot = record(raw);
      if (!pot || pot.displayed !== true || typeof pot.id !== "string" || idCounts.get(pot.id) !== 1) continue;
      const species = speciesIds.find(id => id === pot.species);
      const grade = POT_GRADES.find(grade => grade === (pot.grade === "黄" ? "黃" : pot.grade));
      if (species === undefined || grade === undefined) continue;
      // One position per species. Do not double credit or guess which of
      // multiple persisted displayed records is currently in that position.
      bySpecies.set(species, bySpecies.has(species) ? null : grade);
    }
  }
  const displayed = speciesIds.map(species => {
    const grade = bySpecies.get(species) ?? null;
    return {species, grade, contribution: grade === null ? 0 : potDisplayBonus(species, grade)};
  });
  const total = displayed.reduce((sum,pot) => sum + pot.contribution, 0);
  const slots = thresholds.map((threshold,index) => ({slot:index+1,threshold,unlocked:total>=threshold}));
  const next = slots.find(slot => !slot.unlocked);
  return {
    total,
    max: 120 as const,
    lightTier: caveLingyunLightTier(total),
    displayed,
    slots,
    unlockedCount: slots.filter(slot=>slot.unlocked).length,
    nextRequired: next ? next.threshold-total : null,
  };
}
