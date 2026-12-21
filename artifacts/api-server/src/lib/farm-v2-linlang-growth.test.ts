import { describe, expect, it } from "vitest";
import { addLinlangGrowthSpeed, executeLinlangSowTransaction } from "./farm-v2-linlang-growth";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { createMissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import type { WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

const base = 4 * 60 * 60 * 1000;
const now = Date.UTC(2026,11,16);
function state(catalogId = "DF001") {
  const warehouse: WorkshopWarehouse = {
    ...createEmptyFarmWarehouse(),
    workshop: {
      pots: ([1,2,3,4,5,6] as const).map(species=>({id:"p"+species,species,grade:"神",displayed:true,acquiredAt:1})),
      decor: [{id:"decor",catalogId,slot:1,acquiredAt:2}],
      decorGallery: {[catalogId]: 1},
      potGallery: {},
      materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
      decorMode: "manual",
    },
  };
  warehouse.seeds[1] = 20;
  return { land: createInitialLandEntities()[0], warehouse, missions: createMissionState(now) };
}
describe("Linlang sow-time growth", () => {
  it.each([["DF001",201],["DF016",202],["DF026",204],["DF036",208]])("preserves the exact grade of %s", (item, rate) => {
    const fresh = state(item);
    const result = executeLinlangSowTransaction({ state: fresh, now, display:"1", growth:"1" });
    expect(result.land).toMatchObject({plantedAt:now, maturesAt:now+Math.ceil(base*200/rate), plantedQuantity:20});
    expect(result.warehouse.seeds[1]).toBe(0);
    expect(fresh.warehouse.seeds[1]).toBe(20);
  });
  it("adds to a pre-existing rate rather than multiplying or rounding first", () => {
    expect(addLinlangGrowthSpeed({numerator:115,denominator:100}, 1)).toEqual({numerator:231,denominator:200});
  });
  it("requires both explicit flags and confirmed owned ordinary placement", () => {
    const s = state();
    for (const [display,growth] of [["0","1"],["1","0"],[true,"1"],["1",undefined]]) {
      expect(executeLinlangSowTransaction({state:s,now,display,growth}).land.maturesAt).toBe(now+base);
    }
    s.warehouse.workshop!.decor[0].slot = 6;
    expect(executeLinlangSowTransaction({state:s,now,display:"1",growth:"1"}).land.maturesAt).toBe(now+base);
    s.warehouse.workshop!.decor[0].slot = 1;
    s.warehouse.workshop!.decorGallery = {};
    expect(executeLinlangSowTransaction({state:s,now,display:"1",growth:"1"}).land.maturesAt).toBe(now+base);
  });
  it("does not rewrite a growing batch or bypass seed checks", () => {
    const s = state();
    const old = {...s, land: {...s.land,lifecycle:"GROWING" as const,plantedAt:now-1,maturesAt:now+base-1}};
    expect(()=>executeLinlangSowTransaction({state:old,now,display:"1",growth:"1"})).toThrow("LAND_NOT_EMPTY");
    expect(old.land.maturesAt).toBe(now+base-1);
    s.warehouse.seeds[1]=19;
    expect(()=>executeLinlangSowTransaction({state:s,now,display:"1",growth:"1"})).toThrow("INSUFFICIENT_SEEDS_FOR_FULL_BATCH");
  });
});
