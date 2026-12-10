import { describe, expect, it } from "vitest";
import { createInitialLandEntities } from "./landRuntime";
import {
  createFarmerState,
  reconcileFarmerEntitlement,
  setFarmerLandEnabled,
  settleFarmerLand,
} from "./farmerRuntime";

const HOUR = 60 * 60 * 1000;

describe("Farm V2 farmer runtime", () => {
  it("unlocks only at effective paid 999", () => {
    let farmer = createFarmerState();
    farmer = reconcileFarmerEntitlement(farmer, 998);
    expect(farmer.entitled).toBe(false);
    farmer = reconcileFarmerEntitlement(farmer, 999);
    expect(farmer.entitled).toBe(true);
  });

  it("is independently enabled per land", () => {
    let farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
    farmer = setFarmerLandEnabled(farmer, 3, false);
    expect(farmer.enabledByLand[2]).toBe(true);
    expect(farmer.enabledByLand[3]).toBe(false);
  });

  it("does nothing when disabled, not entitled, or access is suspended", () => {
    const land = {
      ...createInitialLandEntities()[1],
      lifecycle: "MATURE" as const,
      accessActive: true,
      plantedQuantity: 10,
      plantedAt: 0,
      maturesAt: 6 * HOUR,
    };
    const farmer = createFarmerState();
    expect(
      settleFarmerLand({ farmer, land, seedsAvailable: 100, now: 20 * HOUR }),
    ).toEqual({
      land,
      seedsRemaining: 100,
      harvestedQuantity: 0,
      completedCycles: 0,
    });
  });

  it("settles only complete cycles and never creates seed debt", () => {
    let farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
    farmer = setFarmerLandEnabled(farmer, 2, true);
    const land = {
      ...createInitialLandEntities()[1],
      lifecycle: "GROWING" as const,
      accessActive: true,
      plantedQuantity: 10,
      plantedAt: 0,
      maturesAt: 6 * HOUR,
    };

    const result = settleFarmerLand({
      farmer,
      land,
      seedsAvailable: 25,
      now: 20 * HOUR,
    });

    // Existing batch harvests at 6h; seed batches at 12h and 18h harvest.
    // Only 5 seeds remain, so no new full 10-seed batch can be planted.
    expect(result.harvestedQuantity).toBe(30);
    expect(result.completedCycles).toBe(3);
    expect(result.seedsRemaining).toBe(5);
    expect(result.land.lifecycle).toBe("EMPTY");
  });

  it("leaves the first not-yet-mature replanted batch growing", () => {
    let farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
    farmer = setFarmerLandEnabled(farmer, 2, true);
    const land = {
      ...createInitialLandEntities()[1],
      lifecycle: "GROWING" as const,
      accessActive: true,
      plantedQuantity: 10,
      plantedAt: 0,
      maturesAt: 6 * HOUR,
    };

    const result = settleFarmerLand({
      farmer,
      land,
      seedsAvailable: 20,
      now: 13 * HOUR,
    });

    expect(result.harvestedQuantity).toBe(20);
    expect(result.completedCycles).toBe(2);
    expect(result.seedsRemaining).toBe(0);
    expect(result.land.lifecycle).toBe("GROWING");
    expect(result.land.plantedAt).toBe(12 * HOUR);
    expect(result.land.maturesAt).toBe(18 * HOUR);
  });

  it("field 6 consumes only stored chaos seeds and never creates pending seeds", () => {
    let farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
    farmer = setFarmerLandEnabled(farmer, 6, true);
    const land = {
      ...createInitialLandEntities()[5],
      lifecycle: "EMPTY" as const,
      accessActive: true,
    };

    const noSeed = settleFarmerLand({
      farmer,
      land,
      seedsAvailable: 0,
      now: 1000,
    });
    expect(noSeed.land.lifecycle).toBe("EMPTY");
    expect(noSeed.seedsRemaining).toBe(0);

    const oneSeed = settleFarmerLand({
      farmer,
      land,
      seedsAvailable: 1,
      now: 1000,
    });
    expect(oneSeed.land.lifecycle).toBe("GROWING");
    expect(oneSeed.seedsRemaining).toBe(0);
    expect(oneSeed.land.maturesAt).toBe(1000 + 60 * HOUR);
  });
});

it("emits original raw action quantities and times for successful automatic catch-up", () => {
  const farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
  const land = {
    ...createInitialLandEntities()[1],
    lifecycle: "GROWING" as const,
    accessActive: true,
    plantedQuantity: 7, // e.g. part of the first batch was borrowed
    plantedAt: 0,
    maturesAt: 6 * HOUR,
  };
  const activity: object[] = [];
  const result = settleFarmerLand({ farmer, land, seedsAvailable: 20, now: 15 * HOUR, onActivity: (event) => activity.push(event) });
  expect(activity).toEqual([
    { event: "harvest", species: 2, quantity: 7, occurredAt: 6 * HOUR },
    { event: "plant", species: 2, quantity: 10, occurredAt: 6 * HOUR },
    { event: "harvest", species: 2, quantity: 10, occurredAt: 12 * HOUR },
    { event: "plant", species: 2, quantity: 10, occurredAt: 12 * HOUR },
  ]);
  expect(result.harvestedQuantity).toBe(17);
  expect(result.seedsRemaining).toBe(0);
  expect(result.land.maturesAt).toBe(18 * HOUR);
});

it("emits only successful batches, not seed shortage, disabled or not-yet-mature actions", () => {
  let farmer = reconcileFarmerEntitlement(createFarmerState(), 999);
  const land = createInitialLandEntities()[0];
  const activity: object[] = [];
  const run = (seedsAvailable: number, now: number, field = land) =>
    settleFarmerLand({ farmer, land: field, seedsAvailable, now, onActivity: (event) => activity.push(event) });
  run(19, 1 * HOUR);
  farmer = setFarmerLandEnabled(farmer, 1, false);
  run(20, 2 * HOUR);
  expect(activity).toEqual([]);
  farmer = setFarmerLandEnabled(farmer, 1, true);
  const planted = run(20, 3 * HOUR);
  run(0, 6 * HOUR, planted.land);
  run(0, 7 * HOUR, planted.land);
  expect(activity).toEqual([
    { event: "plant", species: 1, quantity: 20, occurredAt: 3 * HOUR },
    { event: "harvest", species: 1, quantity: 20, occurredAt: 7 * HOUR },
  ]);
});
