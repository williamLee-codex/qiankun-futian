import { describe, expect, it } from "vitest";
import { capturePlanterYieldAtSow, quotePlanterOnlyHarvest } from "./farmPlanterYieldCandidate";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { NEWBIE_WINDOW_MS } from "./timeRuntime";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import { POT_GRADES } from "./potRuntime";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";
import type { FarmLandId } from "./canonicalLandData";

const plantedAt = 1_802_000_000_000;
const input = {
  landId: 5 as const, plantedAt, harvestedAt: plantedAt + 12 * 3600_000,
  firstFarmEnteredAt: plantedAt-NEWBIE_WINDOW_MS,
  rawQuantity: 3, remainderHundredths: 0, settlementFormationYieldPercent: 0,
  otherYieldEffectsActive: false,
};

function farm(grade: typeof POT_GRADES[number] = "黃", premium = false) {
  const base = createEmptyFarmWarehouse();
  return {
    ...base,
    workshop: {
      ...workshopState(base),
      pots: [
        { id: "lhs", species: 4, grade, displayed: true, acquiredAt: 1 },
        { id: "rhs", species: 5, grade, displayed: true, acquiredAt: 2 },
        { id: "hidden", species: 5, grade: "神", displayed: false, acquiredAt: 3 },
      ],
      formations: premium ? [{ id: PREMIUM_FORMATION_ID, expiresAt: null }] : [],
      activeFormation: premium ? PREMIUM_FORMATION_ID : null,
    },
  } satisfies WorkshopWarehouse;
}

describe("isolated ordinary planter snapshot and exact carry candidate", () => {
  it("takes the server-owned displayed species for the correct half, across all grades", () => {
    for (const [i, grade] of POT_GRADES.entries()) {
      for (const landId of [1, 2, 3, 4, 5, 6] as const) {
        const snapshot = capturePlanterYieldAtSow({ warehouse: farm(grade), landId, plantedAt });
        expect(snapshot).toEqual({ landId, plantedAt, planterPercent: [1, 3, 6, 10, 15, 25][i], formationAtSowPercent: 0 });
      }
    }
  });

  it("uses a saved percentage even after the player replaces the displayed planter", () => {
    const snapshot = capturePlanterYieldAtSow({ warehouse: farm("黃"), landId: 5, plantedAt });
    const next = capturePlanterYieldAtSow({ warehouse: farm("神"), landId: 5, plantedAt: plantedAt + 1 });
    expect(quotePlanterOnlyHarvest({ ...input, snapshot })).toEqual({ kind: "planter-only", credit: 3, remainderHundredths: 3 });
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: next }).kind).toBe("legacy-batch");
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: null }).kind).toBe("legacy-batch");
  });

  it("keeps exact hundredths over small harvests without one-ceil-per-batch inflation", () => {
    let carry = 0;
    let credits = 0;
    for (let n = 0; n < 34; n++) {
      const batchTime = plantedAt + n * 1000;
      const snapshot = capturePlanterYieldAtSow({ warehouse: farm(), landId: 5, plantedAt: batchTime });
      const result = quotePlanterOnlyHarvest({ ...input, plantedAt: batchTime, snapshot, remainderHundredths: carry });
      if (result.kind !== "planter-only") throw Error(result.kind);
      carry = result.remainderHundredths;
      credits += result.credit;
    }
    expect([credits, carry]).toEqual([103, 2]); // base 102 + floor(1.02)
  });

  it("adds newbie +500% once, preserves the exact eligibility edge, and excludes fixed charm credit", () => {
    const snapshot = capturePlanterYieldAtSow({ warehouse: farm("神"), landId: 5, plantedAt });
    const firstFarmEnteredAt = input.harvestedAt - NEWBIE_WINDOW_MS + 1;
    expect(quotePlanterOnlyHarvest({ ...input, firstFarmEnteredAt, snapshot }))
      .toEqual({ kind: "planter-only", credit: 18, remainderHundredths: 75 });
    expect(quotePlanterOnlyHarvest({ ...input, firstFarmEnteredAt, harvestedAt: input.harvestedAt + 1, snapshot }))
      .toEqual({ kind: "planter-only", credit: 3, remainderHundredths: 75 });
  });

  it("won't quote an amount for mixed yield stages or infer a benefit for a missing match", () => {
    const neutral = capturePlanterYieldAtSow({ warehouse: farm(), landId: 5, plantedAt });
    const mixed = capturePlanterYieldAtSow({ warehouse: farm("黃", true), landId: 5, plantedAt });
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: mixed })).toEqual({ kind: "mixed-rules-unresolved" });
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: neutral, settlementFormationYieldPercent: 15 })).toEqual({ kind: "mixed-rules-unresolved" });
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: neutral, otherYieldEffectsActive: true })).toEqual({ kind: "mixed-rules-unresolved" });
    const empty = capturePlanterYieldAtSow({ warehouse: createEmptyFarmWarehouse(), landId: 5, plantedAt });
    expect(empty).toBeNull();
    expect(quotePlanterOnlyHarvest({ ...input, snapshot: neutral, landId: 4 as FarmLandId }).kind).toBe("legacy-batch");
  });

  it("rejects corrupt carry and overflowing credited quantities before a state write", () => {
    const snapshot = capturePlanterYieldAtSow({ warehouse: farm("神"), landId: 5, plantedAt });
    expect(() => quotePlanterOnlyHarvest({ ...input, snapshot, remainderHundredths: 100 })).toThrow("FARM_PLANTER_YIELD_INVALID_STATE");
    expect(() => quotePlanterOnlyHarvest({ ...input, snapshot, rawQuantity: Number.MAX_SAFE_INTEGER })).toThrow("FARM_PLANTER_YIELD_UNSAFE_QUANTITY");
  });
});
