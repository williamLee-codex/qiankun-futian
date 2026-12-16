import { createHash } from "node:crypto";

export const RANDOM_POT_GRADES = ["黃", "地"] as const;
export type RandomPotGrade = (typeof RANDOM_POT_GRADES)[number];
export const FARM_SPECIES = [1, 2, 3, 4, 5, 6] as const;

export function isRandomPotGrade(value: unknown): value is RandomPotGrade {
  return typeof value === "string" && (RANDOM_POT_GRADES as readonly string[]).includes(value);
}

/**
 * The grade is fixed by the voucher and the species set is the six approved
 * farm species. The draw is derived from the user and their request id, so the
 * server alone decides it and the same request always yields the same pot.
 */
export function drawRandomPot(input: { userId: string; requestId: string; grade: RandomPotGrade }) {
  if (!isRandomPotGrade(input.grade)) throw new Error("RANDOM_POT_GRADE_INVALID");
  const digest = createHash("sha256")
    .update(`farm_v2_random_pot:${input.userId.toLowerCase()}:${input.requestId.toLowerCase()}:${input.grade}`)
    .digest();
  const species = FARM_SPECIES[digest[0]! % FARM_SPECIES.length]!;
  return { id: `pot-${species}-${input.grade}`, species, grade: input.grade };
}

export function randomPotPath(grade: RandomPotGrade): string {
  return grade === "黃" ? "farm/v2/consumables/random-yellow-pot" : "farm/v2/consumables/random-earth-pot";
}
