import { describe, expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { createInitialLandEntities, type FarmLandEntity } from "./landRuntime";
import { createFarmerState } from "./farmerRuntime";
import { executeFarmerLandTransaction } from "./farmerLandTransaction";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import { createFarmerGrowthSchedule, createFarmerEffectSchedule, type FarmerGrowthSnapshot } from "./farmerGrowthSchedule";

const T = Date.UTC(2026, 11, 10);
const H = 3_600_000;
const baseDuration = 4 * H;
const enhanced = 9_931_035;
const neutral: FarmerGrowthSnapshot = { activeFormation: null, formations: [], pots: [] };
const max: FarmerGrowthSnapshot = {
  activeFormation: PREMIUM_FORMATION_ID,
  formations: [{ id: PREMIUM_FORMATION_ID, expiresAt: null }],
  pots: [{ id: "gold", species: 1, grade: "神", displayed: true, acquiredAt: 0 }],
};
const farmer = { ...createFarmerState(), entitled: true };
const warehouse = { ...createEmptyFarmWarehouse(), seeds: { 1: 80, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 } };
const empty = createInitialLandEntities(new Set([1]))[0];
const oldCrop: FarmLandEntity = { ...empty, lifecycle: "GROWING", plantedQuantity: 20, plantedAt: T - 5 * H, maturesAt: T - H };

describe("Farmer offline growth uses the sources known at each actual planting", () => {
  it("starts a fresh batch with +20% +25% and only its standard seed deduction", () => {
    const growthAt = createFarmerGrowthSchedule({ activeFromMs:T, baseline:max, events:[] });
    const result = executeFarmerLandTransaction({ farmer, land:empty, warehouse, firstFarmEnteredAt:T-10*24*H, now:T, growthAt });
    expect(result.land).toMatchObject({ plantedAt:T, maturesAt:T+enhanced, plantedQuantity:20 });
    expect(result.warehouse.seeds[1]).toBe(60);
  });

  it("keeps a pre-cutover crop and later catches up using each dated formation or planter state", () => {
    const growthAt = createFarmerGrowthSchedule({ activeFromMs:T, baseline:max,
      events:[
        { atMs:T + 4*H, snapshot:neutral },
        { atMs:T + 8*H, snapshot:max },
      ],
    });
    const result = executeFarmerLandTransaction({ farmer, land:oldCrop, warehouse,
      firstFarmEnteredAt:T-10*24*H, now:T+11*H, growthAt });
    // First old harvest T-1h; historical replant before cutover -> T+3h.
    // +45% at T+3h -> T+3h+enhanced. Placement at this later timestamp is
    // neutral. The following replant, after T+8h, uses +45% again.
    const latestPlanting = T + 3*H + enhanced + baseDuration;
    expect(result.completedCycles).toBe(4);
    expect(result.creditedHarvestQuantity).toBe(80);
    expect(result.land).toMatchObject({ plantedAt:latestPlanting, maturesAt:latestPlanting+enhanced });
    expect(result.warehouse.seeds[1]).toBe(0);
    expect(oldCrop.maturesAt).toBe(T-H);
  });

  it("retains the persisted maturity when a displayed planter changes before that crop is harvested", () => {
    const growthAt = createFarmerGrowthSchedule({ activeFromMs:T-H, baseline:max, events:[{atMs:T+H,snapshot:neutral}] });
    const land: FarmLandEntity = { ...empty, lifecycle:"GROWING", plantedQuantity:20, plantedAt:T, maturesAt:T+enhanced };
    const at = T+enhanced;
    const before = executeFarmerLandTransaction({ farmer, land, warehouse, firstFarmEnteredAt:T, now:at-1, growthAt });
    expect(before.land).toEqual(land);
    expect(before.creditedHarvestQuantity).toBe(0);
    const after = executeFarmerLandTransaction({ farmer, land, warehouse, firstFarmEnteredAt:T, now:at, growthAt });
    expect(after.creditedHarvestQuantity).toBe(120);
    expect(after.land).toMatchObject({ plantedAt:at, maturesAt:at+baseDuration });
  });

  it("honors exact formation expiry and does not infer anything before activation", () => {
    const schedule = createFarmerGrowthSchedule({ activeFromMs:T, baseline:{ ...max,
      formations:[{id:PREMIUM_FORMATION_ID,expiresAt:T+10}] },events:[] });
    expect(schedule(1,T-1)).toBeUndefined();
    expect(schedule(1,T+9)).toBe(enhanced);
    expect(schedule(1,T+10)).toBe(11_520_000);
    expect(schedule(4,T+10)).toBe(10 * H);
  });

  it("evaluates the 7-day newbie rule using the real harvest timestamp on each batch", () => {
    const growthAt = createFarmerGrowthSchedule({ activeFromMs:T-3*H, baseline:max, events:[] });
    const result = executeFarmerLandTransaction({ farmer, land:oldCrop, warehouse,
      firstFarmEnteredAt:T-7*24*H, now:T+3*H, growthAt });
    expect(result.completedCycles).toBe(2);
    expect(result.creditedHarvestQuantity).toBe(140);
    expect(result.warehouse.crops[1]).toBe(140);
  });
});

it("credits only the verified spirit active at each automatic harvest, not the spirit active at next login", () => {
  const sources = createFarmerEffectSchedule({ sourceVersion:2, activeFromMs:T, baseline:neutral, events:[] });
  const input = { farmer, land:{...empty,lifecycle:"GROWING" as const,plantedQuantity:20,plantedAt:T,maturesAt:T+4*H},
    warehouse, firstFarmEnteredAt:T-10*24*H, now:T+13*H,
    ...sources, harvestCutoverMs:T,
    spiritHarvestAt: (id: number, at: number): 0 | 10 | 15 => {
      if (id > 5) return 0;
      return at < T+8*H ? 10 : at >= T+9*H ? 15 : 0;
    },
  };
  const got = executeFarmerLandTransaction(input);
  expect(got.completedCycles).toBe(3);
  expect(got.creditedHarvestQuantity).toBe(65); // 22 + 20 (expired) + 23
  expect(got.warehouse.crops[1]).toBe(65);
  expect(got.harvestCarry).toMatchObject({landId:1,cropHundredths:6500,carryOut:0,creditedQuantity:65});
  const unknown = executeFarmerLandTransaction({...input,spiritHarvestAt:undefined});
  expect(unknown.creditedHarvestQuantity).toBe(60);
});
