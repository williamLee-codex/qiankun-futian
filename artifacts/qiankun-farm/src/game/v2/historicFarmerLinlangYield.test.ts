import { describe, expect, it } from "vitest";
import { executeHistoricFarmerLandTransaction0051 } from "./historicFarmerLandTransaction0051";
import { createFarmerState } from "./farmerRuntime";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { readLinlangYieldCarry, stampLinlangYieldBatch } from "./linlangYieldBonus";

const H = 3600000;
const enteredAt = Date.parse("2026-11-01T00:00:00Z");
const plantedAt = enteredAt + 160 * H;
const sources = { formation: { growth: 0, harvest: 0 }, planter: { growth: 0, harvest: 0 } };

function run(sownYieldUnits?: number) {
  const seeds = createEmptyFarmWarehouse();
  seeds.seeds[1] = 40;
  const warehouse = sownYieldUnits === undefined
    ? seeds
    : stampLinlangYieldBatch(seeds, 1, plantedAt, sownYieldUnits);
  return executeHistoricFarmerLandTransaction0051({
    farmer: {
      ...createFarmerState(), entitled: true,
      enabledByLand: { 1: true, 2: false, 3: false, 4: false, 5: false, 6: false },
    },
    land: {
      landId: 1, lifecycle: "GROWING", accessActive: true,
      plantedQuantity: 20, plantedAt, maturesAt: enteredAt + 164 * H,
    },
    warehouse,
    firstFarmEnteredAt: enteredAt,
    now: enteredAt + 164 * H + 60000,
    harvestCutoverMs: enteredAt,
    harvestSourceAt: () => sources,
    growthAt: () => 4 * H,
  });
}

describe("Linlang yield on the dedicated farmer", () => {
  it("pays nothing for a batch without a trusted sow-time stamp", () => {
    const result = run();
    expect(result.creditedHarvestQuantity).toBe(120);
    expect(readLinlangYieldCarry(result.warehouse, 1)).toEqual({ hundredths: 0, halfHundredth: 0 });
    // The farmer never invents a stamp for the batch it plants itself.
    expect(result.warehouse.linlangYieldV1?.batchByLand?.[1]).toBeUndefined();
  });

  it("pays the frozen sow-time rate once and carries the remainder", () => {
    const result = run(8);
    expect(result.creditedHarvestQuantity).toBe(120);
    expect(readLinlangYieldCarry(result.warehouse, 1)).toEqual({ hundredths: 80, halfHundredth: 0 });
    expect(result.warehouse.linlangYieldV1?.batchByLand?.[1]).toBeUndefined();
  });

  it("adds a whole bonus exactly once and never twice", () => {
    const result = run(40);
    expect(result.creditedHarvestQuantity).toBe(124);
    expect(readLinlangYieldCarry(result.warehouse, 1)).toEqual({ hundredths: 0, halfHundredth: 0 });
  });
});
