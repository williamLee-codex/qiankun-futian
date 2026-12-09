import { describe, expect, it } from "vitest";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import { nextPotAbilityForGrade, potAbilityForGrade } from "./potAbilityMatrix";

describe("canonical Farm V2 planter abilities", () => {
  const percent = [1, 3, 6, 10, 15, 25];
  it("matches the six approved ranks and only applies each effect to its assigned plots or cap", () => {
    for (const [i, grade] of POT_GRADES.entries()) {
      expect(potAbilityForGrade(1, grade)).toEqual({ kind: "growth", fields: [1, 2, 3], percent: percent[i] });
      expect(potAbilityForGrade(2, grade)).toEqual({ kind: "growth", fields: [4, 5, 6], percent: percent[i] });
      expect(potAbilityForGrade(3, grade)).toEqual({ kind: "friends", slots: [5, 10, 15, 20, 30, 50][i] });
      expect(potAbilityForGrade(4, grade)).toEqual({ kind: "yield", fields: [1, 2, 3], percent: percent[i] });
      expect(potAbilityForGrade(5, grade)).toEqual({ kind: "yield", fields: [4, 5, 6], percent: percent[i] });
      expect(potAbilityForGrade(6, grade)).toEqual({
        kind: "chaos", displayedHours: 720, chaosSeeds: [1, 1, 2, 2, 3, 3][i], earthVouchers: [0, 1, 0, 2, 0, 3][i],
      });
    }
  });

  it("compares the same species with its immediate next grade, never cycling 神 to 黃", () => {
    for (const { id } of FARM_V2_LANDS) {
      for (const [i, grade] of POT_GRADES.entries()) {
        const next = POT_GRADES[i + 1];
        expect(nextPotAbilityForGrade(id, grade)).toEqual(next ? { grade: next, ability: potAbilityForGrade(id, next) } : null);
      }
    }
  });
});
