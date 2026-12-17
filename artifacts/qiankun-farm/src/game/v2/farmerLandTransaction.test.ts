import { test, expect } from "vitest";
import { executeFarmerLandTransaction } from "./farmerLandTransaction";
import { createFarmerState } from "./farmerRuntime";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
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

test("reports actual offline sowing and harvest timestamps, including a replant still growing", () => {
  const cutoff = Date.parse("2026-12-13T21:00:00Z");
  const warehouse = createEmptyFarmWarehouse();
  warehouse.seeds[1] = 40;
  const events: unknown[] = [];
  const input = {
    farmer: { ...createFarmerState(), entitled: true },
    land: {landId: 1 as const, lifecycle: "GROWING" as const, accessActive: true,
      plantedQuantity: 20, plantedAt: cutoff - 5 * H, maturesAt: cutoff - H},
    warehouse, firstFarmEnteredAt: enteredAt, now: cutoff + 5 * H,
  };
  const result = executeFarmerLandTransaction({...input, onActivity: (event: unknown) => events.push(event)});
  expect(events).toEqual([
    {event:"harvest",species:1,quantity:20,occurredAt:cutoff-H},
    {event:"plant",species:1,quantity:20,occurredAt:cutoff-H},
    {event:"harvest",species:1,quantity:20,occurredAt:cutoff+3*H},
    {event:"plant",species:1,quantity:20,occurredAt:cutoff+3*H},
  ]);
  expect(result).toEqual(executeFarmerLandTransaction(input));
  expect(result.creditedHarvestQuantity).toBe(40);
  expect(result.land).toMatchObject({lifecycle:"GROWING", plantedAt:cutoff+3*H, maturesAt:cutoff+7*H});
});

test("does not report activity for unavailable lands or a missing seed batch", () => {
  const warehouse = createEmptyFarmWarehouse();
  const events: unknown[] = [];
  const input = {
    farmer: {...createFarmerState(), entitled:true},
    land: {landId: 1 as const,lifecycle:"EMPTY" as const,accessActive:true, plantedQuantity:0,plantedAt:null,maturesAt:null},
    warehouse, firstFarmEnteredAt: enteredAt, now: enteredAt + H,
    onActivity:(event: unknown)=>events.push(event),
  };
  executeFarmerLandTransaction(input);
  warehouse.seeds[1] = 20;
  executeFarmerLandTransaction({...input,land:{...input.land,accessActive:false}});
  expect(events).toEqual([]);
  executeFarmerLandTransaction(input);
  expect(events).toEqual([{event:"plant",species:1,quantity:20,occurredAt:enteredAt+H}]);
});
