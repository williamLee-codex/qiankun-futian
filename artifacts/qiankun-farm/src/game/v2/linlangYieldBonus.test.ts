import { describe, expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";
import {
  LINLANG_YIELD_UNITS_MAX, creditLinlangYield, readLinlangYieldCarry, settleLinlangHarvestUnits,
  stampLinlangYieldBatch,
} from "./linlangYieldBonus";

const fresh = (): WorkshopWarehouse => createEmptyFarmWarehouse();

describe("Linlang yield settlement", () => {
  it("adds the bonus to the raw quantity once and keeps the carry exact", () => {
    expect(settleLinlangHarvestUnits({ cropHundredths: 0, rawQuantity: 200, carryHundredths: 0, halfHundredth: 0, linlangHalfPercentUnits: 40 }))
      .toEqual({ creditedQuantity: 40, carryHundredths: 0, halfHundredth: 0 });
    expect(settleLinlangHarvestUnits({ cropHundredths: 0, rawQuantity: 3, carryHundredths: 0, halfHundredth: 0, linlangHalfPercentUnits: 1 }))
      .toEqual({ creditedQuantity: 0, carryHundredths: 1, halfHundredth: 1 });
  });

  it("carries the existing hundredths and the half bit forward", () => {
    expect(settleLinlangHarvestUnits({ cropHundredths: 55, rawQuantity: 10, carryHundredths: 7, halfHundredth: 1, linlangHalfPercentUnits: 5 }))
      .toEqual({ creditedQuantity: 0, carryHundredths: 87, halfHundredth: 1 });
  });

  it("rejects out-of-range rates and malformed carry", () => {
    const base = { cropHundredths: 0, rawQuantity: 10, carryHundredths: 0, halfHundredth: 0 as const };
    expect(() => settleLinlangHarvestUnits({ ...base, linlangHalfPercentUnits: LINLANG_YIELD_UNITS_MAX + 1 })).toThrow("FARM_HARVEST_INVALID_CARRY");
    expect(() => settleLinlangHarvestUnits({ ...base, linlangHalfPercentUnits: -1 })).toThrow("FARM_HARVEST_INVALID_CARRY");
    expect(() => settleLinlangHarvestUnits({ ...base, rawQuantity: 1.5, linlangHalfPercentUnits: 1 })).toThrow("FARM_HARVEST_INVALID_CARRY");
  });

  it("credits the stamped rate and ignores a stale or missing stamp", () => {
    const stamped = stampLinlangYieldBatch(fresh(), 1, 500, 40);
    const hit = creditLinlangYield({ warehouse: stamped, landId: 1, plantedAt: 500, rawQuantity: 25 });
    expect(hit.creditedQuantity).toBe(5);
    expect(hit.warehouse.crops[1]).toBe(5);
    expect(hit.warehouse.linlangYieldV1?.batchByLand?.[1]).toBeUndefined();

    const stale = creditLinlangYield({ warehouse: stamped, landId: 1, plantedAt: 501, rawQuantity: 25 });
    expect(stale.creditedQuantity).toBe(0);
    expect(stale.warehouse.crops[1]).toBe(0);
    expect(creditLinlangYield({ warehouse: fresh(), landId: 1, plantedAt: null, rawQuantity: 25 }).creditedQuantity).toBe(0);
  });

  it("accumulates the sub-crop remainder across batches per land", () => {
    const first = creditLinlangYield({
      warehouse: stampLinlangYieldBatch(fresh(), 1, 100, 8), landId: 1, plantedAt: 100, rawQuantity: 20,
    });
    expect(first.creditedQuantity).toBe(0);
    expect(readLinlangYieldCarry(first.warehouse, 1)).toEqual({ hundredths: 80, halfHundredth: 0 });
    const second = creditLinlangYield({
      warehouse: stampLinlangYieldBatch(first.warehouse, 1, 200, 8), landId: 1, plantedAt: 200, rawQuantity: 20,
    });
    expect(second.creditedQuantity).toBe(1);
    expect(readLinlangYieldCarry(second.warehouse, 1)).toEqual({ hundredths: 60, halfHundredth: 0 });
    expect(readLinlangYieldCarry(second.warehouse, 2)).toEqual({ hundredths: 0, halfHundredth: 0 });
  });

  it("does not stamp an invalid batch", () => {
    expect(() => stampLinlangYieldBatch(fresh(), 1, 0, 41)).toThrow("FARM_HARVEST_INVALID_BATCH");
    expect(() => stampLinlangYieldBatch(fresh(), 1, -1, 1)).toThrow("FARM_HARVEST_INVALID_BATCH");
  });
});
