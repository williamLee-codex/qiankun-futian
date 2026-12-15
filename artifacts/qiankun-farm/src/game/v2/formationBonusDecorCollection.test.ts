import { describe, expect, it } from "vitest";
import {
  applyGrowthSpeed,
  applyHarvestYield,
  applyCoinReward,
  formationBonuses,
} from "./formationEffects";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import type { WorkshopWarehouse } from "./workshopRuntime";

const warehouse = (collected: number, activeFormation: boolean): WorkshopWarehouse => ({
  workshop: {
    pots: [],
    decor: [],
    potGallery: {},
    decorGallery: Object.fromEntries(Array.from({ length: collected }, (_, i) => [
      `DF${String(i + 1).padStart(3, "0")}`, 100 + i,
    ])),
    materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
    formations: activeFormation ? [{ id: PREMIUM_FORMATION_ID, expiresAt: null }] : [],
    activeFormation: activeFormation ? PREMIUM_FORMATION_ID : null,
  },
} as WorkshopWarehouse);

describe("琳琅藏典加成接入田地結算", () => {
  it("adds the first three unique furnishings to all three settlement dimensions", () => {
    const result = formationBonuses(warehouse(3, false), 200);
    expect(applyGrowthSpeed(1000, result)).toBe(991);
    expect(applyHarvestYield(20, result)).toBe(21);
    expect(applyCoinReward(200, result)).toBe(202);
    expect(result.petAssist).toEqual({ numerator: 1, denominator: 1 });
  });
  it("adds collection percentage points to an active formation, never multiplies", () => {
    const result = formationBonuses(warehouse(30, true), 200);
    expect(applyGrowthSpeed(1300, result)).toBe(1000);
    expect(applyHarvestYield(100, result)).toBe(125);
    expect(applyCoinReward(100, result)).toBe(125);
    expect(result.petAssist).toEqual({ numerator: 120, denominator: 100 });
  });
  it("does not change existing neutral formation result when fewer than three are held", () => {
    const result = formationBonuses(warehouse(2, false), 200);
    expect(applyHarvestYield(20, result)).toBe(20);
    expect(applyCoinReward(20, result)).toBe(20);
  });
});
