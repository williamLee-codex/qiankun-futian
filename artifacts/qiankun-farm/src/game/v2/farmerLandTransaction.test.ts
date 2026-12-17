import { test, expect } from "vitest";
import { executeFarmerLandTransaction } from "./farmerLandTransaction";
import { createFarmerState } from "./farmerRuntime";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { createMissionState, FARM_V2_MISSIONS } from "./missionRuntime";
const H = 3600000;
const enteredAt = Date.parse("2026-11-01T00:00:00Z");
test("FARMER-NEWBIE-001: offline harvests use original maturity, not login time", () => {
  const warehouse = createEmptyFarmWarehouse();
  warehouse.seeds[1] = 40;
  const result = executeFarmerLandTransaction({
    farmer: {
      ...createFarmerState(),
      entitled: true,
      enabledByLand: {
        1: true,
        2: false,
        3: false,
        4: false,
        5: false,
        6: false,
      },
    },
    land: {
      landId: 1,
      lifecycle: "GROWING",
      accessActive: true,
      plantedQuantity: 20,
      plantedAt: enteredAt + 160 * H,
      maturesAt: enteredAt + 164 * H,
    },
    warehouse,
    firstFarmEnteredAt: enteredAt,
    now: enteredAt + 174 * H,
  });
  // 164h blessed; 168h and 172h outside the exact seven-day window.
  expect(result.creditedHarvestQuantity).toBe(160);
  expect(result.warehouse.seeds[1]).toBe(0);
  expect(result.land.lifecycle).toBe("EMPTY");
});

test("farmer cycles advance the daily and weekly task counters", () => {
  const warehouse = createEmptyFarmWarehouse();
  warehouse.seeds[1] = 40;
  const now = enteredAt + 174 * H;
  const missions = createMissionState(enteredAt + 1 * H);
  const result = executeFarmerLandTransaction({
    farmer: { ...createFarmerState(), entitled: true, enabledByLand: { 1: true, 2: false, 3: false, 4: false, 5: false, 6: false } },
    land: {
      landId: 1,
      lifecycle: "GROWING",
      accessActive: true,
      plantedQuantity: 20,
      plantedAt: enteredAt + 160 * H,
      maturesAt: enteredAt + 164 * H,
    },
    warehouse,
    firstFarmEnteredAt: enteredAt,
    now,
    missions,
  });
  expect(result.completedCycles).toBeGreaterThan(0);
  const sowed = FARM_V2_MISSIONS.filter((m) => m.event === "SOW");
  const harvested = FARM_V2_MISSIONS.filter((m) => m.event === "HARVEST");
  for (const mission of sowed)
    expect(result.missions!.progress[mission.id]!.progress)
      .toBe(Math.min(mission.target, result.completedCycles));
  for (const mission of harvested)
    expect(result.missions!.progress[mission.id]!.progress)
      .toBe(Math.min(mission.target, result.completedCycles));
});

test("without a mission state the farmer leaves task counters untouched", () => {
  const warehouse = createEmptyFarmWarehouse();
  warehouse.seeds[1] = 40;
  const result = executeFarmerLandTransaction({
    farmer: { ...createFarmerState(), entitled: true, enabledByLand: { 1: true, 2: false, 3: false, 4: false, 5: false, 6: false } },
    land: {
      landId: 1,
      lifecycle: "GROWING",
      accessActive: true,
      plantedQuantity: 20,
      plantedAt: enteredAt + 160 * H,
      maturesAt: enteredAt + 164 * H,
    },
    warehouse,
    firstFarmEnteredAt: enteredAt,
    now: enteredAt + 174 * H,
  });
  expect(result.missions).toBeUndefined();
});
