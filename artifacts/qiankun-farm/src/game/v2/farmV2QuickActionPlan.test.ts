import { describe, expect, it } from "vitest";
import { planFarmV2QuickAction } from "./farmV2QuickActionPlan";
import type { FarmLandEntity } from "./landRuntime";

const now = 10_000;
const land = (landId: FarmLandEntity["landId"], ready = false): FarmLandEntity => ({
  landId, accessActive: true, lifecycle: ready ? "GROWING" : "EMPTY",
  plantedQuantity: ready ? 20 : 0, plantedAt: ready ? 1 : null, maturesAt: ready ? now : null,
});
const seeds = {1:20,2:10,3:0,4:4,5:3,6:0};
const lands = [land(1,true),land(2),land(3),land(4),land(5),land(6)];

describe("V2 quick farm work plan", () => {
  it.each([["harvest",3],["sow",4],["harvest-sow",5],["smart",6]] as const)(
    "requires active field %s gate %i", (mode, field) => {
      expect(() => planFarmV2QuickAction(mode, lands.map(row => row.landId === field ? {...row, accessActive:false} : row), seeds, now))
        .toThrow("FARM_QUICK_ACTION_LOCKED");
    },
  );
  it("harvests only mature fields and never sows in harvest-only mode", () => {
    expect(planFarmV2QuickAction("harvest", lands, seeds, now)).toEqual({harvest:[1],sow:[],purchases:[]});
    expect(planFarmV2QuickAction("harvest", lands, seeds, now-1).harvest).toEqual([]);
  });
  it("sows in land order, on empty accessible fields with full batches", () => {
    const rows = [...lands].reverse().map(row => row.landId === 4 ? {...row,accessActive:false} : row);
    const plan = planFarmV2QuickAction("harvest-sow", rows, seeds, now);
    expect(plan).toEqual({harvest:[1],sow:[1,2,5],purchases:[]});
    expect(planFarmV2QuickAction("sow", lands, seeds, now).sow).toEqual([2,4,5]);
  });
  it("quotes only purchasable shortages for smart work without consuming seeds", () => {
    const before = structuredClone(seeds);
    const plan = planFarmV2QuickAction("smart", lands, seeds, now);
    expect(plan.purchases).toEqual([{landId:3,packs:1,seedsAdded:6,cost:1}]);
    expect(plan.sow).toEqual([1,2,4,5]);
    expect(seeds).toEqual(before);
  });
  it("never adds newly mature fields to a confirmation or decline", () => {
    const plan = planFarmV2QuickAction("smart", lands, seeds, now, true);
    expect(plan.harvest).toEqual([]);
    expect(plan.sow).toEqual([2,4,5]);
    expect(plan.purchases.map(item => item.landId)).toEqual([3]);
  });
});
