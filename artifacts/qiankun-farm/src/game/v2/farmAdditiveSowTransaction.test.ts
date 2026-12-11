import { describe, expect, it } from "vitest";
import { createInitialLandEntities } from "./landRuntime";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { createMissionState } from "./missionRuntime";
import { executeSowTransaction } from "./farmActionTransactions";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";

const now = 1_802_000_000_000;
const fixture = (expiry: number | null = null) => {
  const base = createEmptyFarmWarehouse();
  const warehouse: WorkshopWarehouse = {
    ...base,
    seeds: { 1: 20, 2: 20, 3: 20, 4: 20, 5: 20, 6: 20 },
    workshop: {
      ...workshopState(base),
      formations: [{ id: PREMIUM_FORMATION_ID, expiresAt: expiry }],
      activeFormation: PREMIUM_FORMATION_ID,
      pots: [
        { id: "low", species: 1, grade: "神", displayed: true, acquiredAt: 1 },
        { id: "high", species: 2, grade: "黃", displayed: true, acquiredAt: 2 },
        { id: "hidden", species: 2, grade: "神", displayed: false, acquiredAt: 3 },
        { id: "yield", species: 4, grade: "神", displayed: true, acquiredAt: 4 },
      ],
    },
  };
  const lands = createInitialLandEntities(new Set([1, 2, 3, 4, 5, 6]));
  return { warehouse, lands, missions: createMissionState(now) };
};

describe("new authenticated batches can use additive planter growth", () => {
  it("sums +20% and +25% before timing the first field, and consumes only its usual seeds", () => {
    const { warehouse, lands, missions } = fixture();
    const result = executeSowTransaction({ state: { land: lands[0], warehouse, missions }, now, additivePlanterGrowth: true });
    expect(result.land.maturesAt).toBe(now + 9_931_035);
    expect(result.land.plantedQuantity).toBe(20);
    expect(result.warehouse.seeds).toEqual({ ...warehouse.seeds, 1: 0 });
    expect(result.warehouse.crops).toEqual(warehouse.crops);
    expect(warehouse.seeds[1]).toBe(20);
  });

  it("uses only the right planter for fields 4–6 and excludes a formation at its expiry", () => {
    const { warehouse, lands, missions } = fixture(now);
    const result = executeSowTransaction({ state: { land: lands[3], warehouse, missions }, now, additivePlanterGrowth: true });
    expect(result.land.maturesAt).toBe(now + 35_643_565);
  });

  it("keeps the legacy duration when the release flag is off and never restarts an existing batch", () => {
    const { warehouse, lands, missions } = fixture();
    const legacy = executeSowTransaction({ state: { land: lands[0], warehouse, missions }, now });
    expect(legacy.land.maturesAt).toBe(now + 12_000_000);
    expect(() => executeSowTransaction({ state: legacy, now: now + 1_000, additivePlanterGrowth: true })).toThrow("LAND_NOT_EMPTY");
    expect(legacy.land.maturesAt).toBe(now + 12_000_000);
  });
});

it("uses a verified +1% at sow across all six lands without changing seed cost",()=>{
 const {warehouse,lands,missions}=fixture();
 for(const land of lands){
   const result=executeSowTransaction({state:{land,warehouse,missions},now,friendshipPercent:1,additivePlanterGrowth:true,additiveHarvest:true});
   const baseline=executeSowTransaction({state:{land,warehouse,missions},now,additivePlanterGrowth:true,additiveHarvest:true});
   expect(result.land.maturesAt!).toBeLessThan(baseline.land.maturesAt!);
   expect(result.warehouse.seeds).toEqual(baseline.warehouse.seeds);
   expect(result.warehouse.harvestSettlementV1?.batchByLand[land.landId]).toMatchObject({friendshipPercent:1});
 }
 const first=executeSowTransaction({state:{land:lands[0],warehouse,missions},now,friendshipPercent:1,additivePlanterGrowth:true,additiveHarvest:true});
 expect(first.land.maturesAt).toBe(now+Math.ceil(14_400_000*100/146));
});
