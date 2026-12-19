import { expect, it } from "vitest";
import { executeLinlangSowTransaction, linlangYieldUnitsForDisplay, stampSownLinlangYield } from "./farm-v2-linlang-growth";
import { executeHistoricFarmerLandTransaction0051 } from "../../../qiankun-farm/src/game/v2/historicFarmerLandTransaction0051";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createFarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { createMissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import type { WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { readLinlangYieldCarry, type LinlangYieldWarehouse } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";

it("stamps a newly auto-sown batch identically to manual sow when its display is proven at that instant", () => {
  const now = Date.UTC(2026, 11, 17);
  const warehouse: WorkshopWarehouse = {
    ...createEmptyFarmWarehouse(),
    workshop: {
      pots: ([1, 2, 3, 4, 5, 6] as const).map(species => ({ id: "p" + species, species, grade: "神", displayed: true, acquiredAt: 1 })),
      decor: [{ id: "decor", catalogId: "DF050", slot: 1, acquiredAt: 2 }],
      decorGallery: { DF050: 1 }, potGallery: {}, materials: { 蘊靈砂: 0, 九霄玉髓: 0 }, decorMode: "manual",
    },
  };
  warehouse.seeds[1] = 40;
  const land = createInitialLandEntities()[0];
  const manual = executeLinlangSowTransaction({ state: {land, warehouse, missions: createMissionState(now)}, now, display:"1", growth:"1" });
  const manualWarehouse = stampSownLinlangYield({ warehouse: manual.warehouse, land: manual.land, display:"1" }) as LinlangYieldWarehouse;
  const autoInput = {
    farmer: { ...createFarmerState(), entitled: true, enabledByLand: { ...createFarmerState().enabledByLand, 1: true } },
    land, warehouse, now, firstFarmEnteredAt: now - 30 * 24 * 3600000,
    linlangYieldUnitsAt: (_landId: number, plantedAt: number) => plantedAt === now ? linlangYieldUnitsForDisplay(warehouse, "1") : undefined,
  };
  const auto = executeHistoricFarmerLandTransaction0051(autoInput);
  expect(auto.warehouse.seeds[1]).toBe(20);
  expect(manualWarehouse.linlangYieldV1?.batchByLand?.[1]).toEqual({ plantedAt: now, halfPercentUnits: 8 });
  expect((auto.warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1]).toEqual(manualWarehouse.linlangYieldV1?.batchByLand?.[1]);
  // The user returns after two maturities. Only the first sow had display
  // provenance; the later offline replant gets the base harvest, not today's rate.
  const loginAt = auto.land.maturesAt! + 4 * 3600000 + 1;
  const settlement = executeHistoricFarmerLandTransaction0051({
    ...autoInput, warehouse: auto.warehouse, land: auto.land, now: loginAt,
    linlangYieldUnitsAt: (_landId, plantedAt) => plantedAt === loginAt ? 8 : undefined,
  });
  expect(settlement.completedCycles).toBe(2);
  expect(settlement.creditedHarvestQuantity).toBe(40);
  expect(settlement.warehouse.seeds[1]).toBe(0);
  expect(settlement.warehouse.crops[1]).toBe(40);
  expect(readLinlangYieldCarry(settlement.warehouse, 1)).toEqual({hundredths: 80, halfHundredth: 0});
  expect((settlement.warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1]).toBeUndefined();

  const replay = executeHistoricFarmerLandTransaction0051({
    ...autoInput, warehouse: settlement.warehouse, land: settlement.land, now: loginAt,
  });
  expect(replay.creditedHarvestQuantity).toBe(0);
  expect(replay.warehouse).toEqual(settlement.warehouse);
});

it("matches manual sow duration when a newly auto-sown crop has a trusted Linlang speed bonus", () => {
  const now = Date.UTC(2026, 11, 17);
  const warehouse: WorkshopWarehouse = {
    ...createEmptyFarmWarehouse(),
    workshop: {
      pots: ([1, 2, 3, 4, 5, 6] as const).map(species => ({ id: "p" + species, species, grade: "神", displayed: true, acquiredAt: 1 })),
      decor: [{ id: "decor", catalogId: "DF001", slot: 1, acquiredAt: 2 }],
      decorGallery: { DF001: 1 }, potGallery: {}, materials: { 蘊靈砂: 0, 九霄玉髓: 0 }, decorMode: "manual",
    },
  };
  warehouse.seeds[1] = 20;
  const land = createInitialLandEntities()[0];
  const manual = executeLinlangSowTransaction({state:{land,warehouse,missions:createMissionState(now)}, now,display:"1",growth:"1"});
  const args = {
    farmer: {...createFarmerState(),entitled:true,enabledByLand:{...createFarmerState().enabledByLand,1:true}},
    land,warehouse,now,firstFarmEnteredAt:now-30*24*3600000,
    linlangGrowthDurationAt: (_landId:number, plantedAt:number) => plantedAt === now ? manual.land.maturesAt! - now : undefined,
  };
  const auto = executeHistoricFarmerLandTransaction0051(args);
  expect(manual.land.maturesAt).toBe(now + Math.ceil(4*3600000*200/201));
  expect(auto.land.maturesAt).toBe(manual.land.maturesAt);
  expect(auto.warehouse.seeds[1]).toBe(manual.warehouse.seeds[1]);
});
