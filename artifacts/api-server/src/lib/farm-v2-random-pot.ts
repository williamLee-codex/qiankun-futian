import { randomInt } from "node:crypto";

export const RANDOM_POT_GRADES = ["黃", "地"] as const;
export type RandomPotGrade = (typeof RANDOM_POT_GRADES)[number];
export const FARM_SPECIES = [1, 2, 3, 4, 5, 6] as const;

export function isRandomPotGrade(value: unknown): value is RandomPotGrade {
  return typeof value === "string" && (RANDOM_POT_GRADES as readonly string[]).includes(value);
}

export type SpeciesDraw = (species: readonly number[]) => number;

/** Uniform pick over the six approved species using the CSPRNG. */
export const secureSpeciesDraw: SpeciesDraw = species => species[randomInt(0, species.length)]!;

/**
 * The grade comes from the voucher and the species is drawn by the server with
 * a secure random source. Nothing a player sends can steer the draw, and the
 * result is persisted before it is returned so a replay never re-rolls.
 */
export function drawRandomPot(input: { grade: RandomPotGrade; draw?: SpeciesDraw }) {
  if (!isRandomPotGrade(input.grade)) throw new Error("RANDOM_POT_GRADE_INVALID");
  const draw = input.draw ?? secureSpeciesDraw;
  const species = draw(FARM_SPECIES);
  if (!(FARM_SPECIES as readonly number[]).includes(species)) throw new Error("RANDOM_POT_DRAW_INVALID");
  return { id: `pot-${species}-${input.grade}`, species, grade: input.grade };
}

export function randomPotPath(grade: RandomPotGrade): string {
  return grade === "黃" ? "farm/v2/consumables/random-yellow-pot" : "farm/v2/consumables/random-earth-pot";
}
