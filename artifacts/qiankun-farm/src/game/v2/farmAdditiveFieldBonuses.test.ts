import { describe, expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { workshopState, type PotAsset } from "./workshopRuntime";
import { NEWBIE_WINDOW_MS } from "./timeRuntime";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import { calculateUnroundedFieldBonus, readFieldBonusSources, totalFieldBonusPercent } from "./farmAdditiveFieldBonuses";

describe("Farm same-stat additive bonuses", () => {
  it("adds +10% and +15% once instead of multiplying the increased base", () => {
    const modifiers = { formation: { growth: 20, harvest: 15 }, spiritBeast: { growth: 0, harvest: 10 } };
    expect(totalFieldBonusPercent(modifiers)).toEqual({ growth: 20, harvest: 25 });
    expect(calculateUnroundedFieldBonus(14_400_000, 100, modifiers)).toEqual({
      growthMs: { numerator: 1_440_000_000, denominator: 120 },
      cropUnits: { numerator: 12_500, denominator: 100 },
    });
  });

  it("keeps harvest fractions exact and does not choose asset rounding", () => {
    const modifiers = { formation: { growth: 20, harvest: 15 }, planter: { growth: 25, harvest: 1 } };
    expect(calculateUnroundedFieldBonus(14_400_000, 3, modifiers)).toEqual({
      growthMs: { numerator: 1_440_000_000, denominator: 145 },
      cropUnits: { numerator: 348, denominator: 100 },
    });
  });

  it("adds five original yields for a new farmer, without multiplying other boosts or growth", () => {
    const firstFarmEnteredAt = 1_802_000_000_000;
    const eligible = { firstFarmEnteredAt, harvestedAt: firstFarmEnteredAt + NEWBIE_WINDOW_MS - 1 };
    const sources = { formation: { growth: 20, harvest: 15 }, planter: { growth: 25, harvest: 1 } };
    expect(calculateUnroundedFieldBonus(14_400_000, 3, {}, eligible).cropUnits)
      .toEqual({ numerator: 1_800, denominator: 100 });
    expect(calculateUnroundedFieldBonus(14_400_000, 3, sources, eligible)).toEqual({
      growthMs: { numerator: 1_440_000_000, denominator: 145 },
      cropUnits: { numerator: 1_848, denominator: 100 },
    });
    expect(calculateUnroundedFieldBonus(14_400_000, 3, sources, {
      firstFarmEnteredAt, harvestedAt: firstFarmEnteredAt + NEWBIE_WINDOW_MS,
    }).cropUnits).toEqual({ numerator: 348, denominator: 100 });
    expect(calculateUnroundedFieldBonus(14_400_000, 3, sources, {
      firstFarmEnteredAt: 0, harvestedAt: eligible.harvestedAt,
    }).cropUnits).toEqual({ numerator: 348, denominator: 100 });
  });

  it("sums eligible formation, planter, spirit-beast, friend and activity percentages per stat", () => {
    expect(totalFieldBonusPercent({
      formation: { growth: 20, harvest: 15 },
      planter: { growth: 25, harvest: 6 },
      spiritBeast: { growth: 0, harvest: 10 },
      friends: { growth: 2, harvest: 2 },
      activity: { growth: 3, harvest: 4 },
    })).toEqual({ growth: 50, harvest: 37 });
    expect(totalFieldBonusPercent({})).toEqual({ growth: 0, harvest: 0 });
  });

  it("selects the matching displayed pot for each of the six fields; does not count Red Ginseng or rocks", () => {
    const base = createEmptyFarmWarehouse();
    const pots: PotAsset[] = [
      { id: "speed-low", species: 1, grade: "神", displayed: true, acquiredAt: 1 },
      { id: "speed-high", species: 2, grade: "玄", displayed: true, acquiredAt: 2 },
      { id: "friends", species: 3, grade: "神", displayed: true, acquiredAt: 3 },
      { id: "yield-low", species: 4, grade: "地", displayed: true, acquiredAt: 4 },
      { id: "yield-high", species: 5, grade: "天", displayed: true, acquiredAt: 5 },
      { id: "chaos", species: 6, grade: "神", displayed: true, acquiredAt: 6 },
      { id: "hidden", species: 5, grade: "神", displayed: false, acquiredAt: 7 },
    ];
    const warehouse = { ...base, workshop: {
      ...workshopState(base), activeFormation: PREMIUM_FORMATION_ID,
      formations: [{ id: PREMIUM_FORMATION_ID, expiresAt: 5_000 }], pots,
    } };
    expect(([1, 2, 3, 4, 5, 6] as const).map((land) => readFieldBonusSources(warehouse, land, 4_999)))
      .toEqual([
        ...Array.from({ length: 3 }, () => ({ formation: { growth: 20, harvest: 15 }, planter: { growth: 25, harvest: 6 } })),
        ...Array.from({ length: 3 }, () => ({ formation: { growth: 20, harvest: 15 }, planter: { growth: 3, harvest: 10 } })),
      ]);
    expect(readFieldBonusSources(warehouse, 6, 5_000).formation)
      .toEqual({ growth: 0, harvest: 0 });
  });

  it("does not double count conflicting displayed records or unverified extra sources", () => {
    const base = createEmptyFarmWarehouse();
    const a: PotAsset = { id: "speed", species: 1, grade: "神", displayed: true, acquiredAt: 4 };
    const warehouse = { ...base, workshop: { ...workshopState(base), pots: [a, { ...a, id: "duplicate" }] } };
    const input = readFieldBonusSources(warehouse, 1, 42);
    expect(input).toEqual({ formation: { growth: 0, harvest: 0 }, planter: { growth: 0, harvest: 0 } });
    expect(totalFieldBonusPercent({ ...input, hiddenItem: { growth: 100, harvest: 100 } } as typeof input))
      .toEqual({ growth: 0, harvest: 0 });
  });

  it("rejects non-integer or unsafe values instead of silently adjusting them", () => {
    expect(() => totalFieldBonusPercent({ activity: { growth: 1.1, harvest: 0 } })).toThrow();
    expect(() => calculateUnroundedFieldBonus(100, -1, {})).toThrow();
    expect(() => calculateUnroundedFieldBonus(Number.MAX_SAFE_INTEGER, 1, {})).toThrow();
  });
});
