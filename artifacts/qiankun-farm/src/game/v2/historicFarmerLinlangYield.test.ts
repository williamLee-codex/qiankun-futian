import { describe, expect, it } from "vitest";
import { executeHistoricFarmerLandTransaction0051 } from "./historicFarmerLandTransaction0051";
import { createFarmerState } from "./farmerRuntime";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { readLinlangYieldCarry } from "./linlangYieldBonus";

const H = 3600000;
const enteredAt = Date.parse("2026-11-01T00:00:00Z");
const sources = { formation: { growth: 0, harvest: 0 }, planter: { growth: 0, harvest: 0 } };

function run(linlangYieldAt?: () => number) {
  const warehouse = createEmptyFarmWarehouse();
  warehouse.seeds[1] = 40;
  const result = executeHistoricFarmerLandTransaction0051({
    farmer: {
      ...createFarmerState(), entitled: true,
      enabledByLand: { 1: true, 2: false, 3: false, 4: false, 5: false, 6: false },
    },
    land: {
      landId: 1, lifecycle: "GROWING", accessActive: true,
      plantedQuantity: 20, plantedAt: enteredAt + 160 * H, maturesAt: enteredAt + 164 * H,
    },
    warehouse,
    firstFarmEnteredAt: enteredAt,
    now: enteredAt + 164 * H + 60000,
    harvestCutoverMs: enteredAt,
    harvestSourceAt: () => sources,
    growthAt: () => 4 * H,
    ...(linlangYieldAt ? { linlangYieldAt } : {}),
  });
  return result;
}

describe("Linlang yield on the dedicated farmer", () => {
  it("keeps the released farmer settlement when no yield rate is supplied", () => {
    const result = run();
    expect(result.creditedHarvestQuantity).toBe(120);
    expect(readLinlangYieldCarry(result.warehouse, 1)).toEqual({ hundredths: 0, halfHundredth: 0 });
    expect(result.warehouse.linlangYieldV1?.batchByLand?.[1]).toBeUndefined();
  });

  it("credits the approved rate once and carries the remainder like the manual path", () => {
    const result = run(() => 8);
    expect(result.creditedHarvestQuantity).toBe(120);
    expect(readLinlangYieldCarry(result.warehouse, 1)).toEqual({ hundredths: 80, halfHundredth: 0 });
    expect(result.harvestCarry?.creditedQuantity).toBe(120);
  });

  it("adds a whole bonus exactly once and never twice", () => {
    expect(run(() => 40).creditedHarvestQuantity).toBe(124);
    expect(readLinlangYieldCarry(run(() => 40).warehouse, 1)).toEqual({ hundredths: 0, halfHundredth: 0 });
  });

  it("stamps the batch the farmer sows for the next cycle", () => {
    const result = run(() => 8);
    expect(result.land.plantedAt).not.toBeNull();
    expect(result.warehouse.linlangYieldV1?.batchByLand?.[1])
      .toEqual({ plantedAt: result.land.plantedAt, halfPercentUnits: 8 });
  });
});
