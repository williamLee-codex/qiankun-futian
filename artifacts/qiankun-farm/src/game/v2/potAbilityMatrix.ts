import type { FarmLandId } from "./canonicalLandData";
import { nextPotGrade, POT_GRADES, type PotGrade } from "./potRuntime";

export type PotAbility =
  | { kind: "growth" | "yield"; fields: readonly FarmLandId[]; percent: number }
  | { kind: "friends"; slots: number }
  | { kind: "chaos"; displayedHours: 720; chaosSeeds: number; earthVouchers: number };

const LOWER_FIELDS = Object.freeze([1, 2, 3] as const);
const UPPER_FIELDS = Object.freeze([4, 5, 6] as const);
const FIELD_PERCENT = [1, 3, 6, 10, 15, 25] as const;
const FRIEND_SLOTS = [5, 10, 15, 20, 30, 50] as const;
const CHAOS_SEEDS = [1, 1, 2, 2, 3, 3] as const;
const EARTH_VOUCHERS = [0, 1, 0, 2, 0, 3] as const;

/** Approved values only. Not a settlement algorithm, activation flag, or cave Lingyun rule. */
export function potAbilityForGrade(species: FarmLandId, grade: PotGrade): PotAbility {
  const rank = POT_GRADES.indexOf(grade);
  if (rank < 0) throw new Error("UNKNOWN_POT_GRADE");
  switch (species) {
    case 1: return { kind: "growth", fields: LOWER_FIELDS, percent: FIELD_PERCENT[rank] };
    case 2: return { kind: "growth", fields: UPPER_FIELDS, percent: FIELD_PERCENT[rank] };
    case 3: return { kind: "friends", slots: FRIEND_SLOTS[rank] };
    case 4: return { kind: "yield", fields: LOWER_FIELDS, percent: FIELD_PERCENT[rank] };
    case 5: return { kind: "yield", fields: UPPER_FIELDS, percent: FIELD_PERCENT[rank] };
    case 6: return { kind: "chaos", displayedHours: 720, chaosSeeds: CHAOS_SEEDS[rank], earthVouchers: EARTH_VOUCHERS[rank] };
    default: throw new Error("UNKNOWN_POT_SPECIES");
  }
}

export function nextPotAbilityForGrade(species: FarmLandId, grade: PotGrade) {
  const next = nextPotGrade(grade);
  return next ? { grade: next, ability: potAbilityForGrade(species, next) } : null;
}
