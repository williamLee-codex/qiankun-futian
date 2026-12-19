import { describe, expect, it } from "vitest";
import { executeLinlangSowTransaction, stampSownLinlangYield } from "./farm-v2-linlang-growth";
import { executeOwnerHarvest0051 } from "../../../qiankun-farm/src/game/v2/ownerHarvest0051";
import { executeOwnerHarvestTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { stampLinlangYieldBatch } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { createMissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { readLinlangYieldCarry, type LinlangYieldWarehouse } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
import type { WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

const now = Date.UTC(2026, 11, 16);
const enteredAt = now - 30 * 24 * 60 * 60 * 1000;

function state(catalogId = "DF050", mode: "manual" | "auto" | "none" = "manual") {
  const warehouse: WorkshopWarehouse = {
    ...createEmptyFarmWarehouse(),
    workshop: {
      pots: ([1, 2, 3, 4, 5, 6] as const).map(species => ({ id: "p" + species, species, grade: "神", displayed: true, acquiredAt: 1 })),
      decor: [{ id: "decor", catalogId, slot: 1, acquiredAt: 2 }],
      decorGallery: { [catalogId]: 1 },
      potGallery: {},
      materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
      decorMode: mode,
    },
  };
  warehouse.seeds[1] = 40;
  return { land: createInitialLandEntities()[0], warehouse, missions: createMissionState(now) };
}

function sow(input: ReturnType<typeof state>, at: number, display: unknown) {
  const result = executeLinlangSowTransaction({ state: input, now: at, display: "1", growth: "1" });
  const warehouse = stampSownLinlangYield({ warehouse: result.warehouse, land: result.land, display });
  return { ...result, warehouse: warehouse as WorkshopWarehouse };
}

describe("Linlang yield wiring", () => {
  it("stamps the approved display rate at sow time only while display is enabled", () => {
    const stamped = sow(state(), now, "1");
    expect((stamped.warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1])
      .toEqual({ plantedAt: now, halfPercentUnits: 8 });
    expect((sow(state(), now, undefined).warehouse as LinlangYieldWarehouse).linlangYieldV1).toBeUndefined();
    expect((sow(state(), now, "0").warehouse as LinlangYieldWarehouse).linlangYieldV1).toBeUndefined();
    expect((sow(state("DF050", "none"), now, "1").warehouse as LinlangYieldWarehouse).linlangYieldV1).toBeUndefined();
  });

  it("credits the yield bonus on harvest and carries the remainder to the next batch", () => {
    const first = sow(state(), now, "1");
    const harvest1 = executeOwnerHarvest0051({
      state: { land: first.land, warehouse: first.warehouse, missions: first.missions },
      firstFarmEnteredAt: enteredAt, now: first.land.maturesAt!,
    });
    expect(harvest1.creditedQuantity).toBe(20);
    expect(readLinlangYieldCarry(harvest1.warehouse as LinlangYieldWarehouse, 1)).toEqual({ hundredths: 80, halfHundredth: 0 });
    expect((harvest1.warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1]).toBeUndefined();

    const second = sow(
      { land: harvest1.land, warehouse: harvest1.warehouse as WorkshopWarehouse, missions: harvest1.missions },
      harvest1.land.plantedAt ?? first.land.maturesAt!, "1",
    );
    const harvest2 = executeOwnerHarvest0051({
      state: { land: second.land, warehouse: second.warehouse, missions: second.missions },
      firstFarmEnteredAt: enteredAt, now: second.land.maturesAt!,
    });
    expect(harvest2.creditedQuantity).toBe(21);
    expect(readLinlangYieldCarry(harvest2.warehouse as LinlangYieldWarehouse, 1)).toEqual({ hundredths: 60, halfHundredth: 0 });
  });

  it("leaves an unstamped batch exactly at the released base quantity", () => {
    const plain = executeLinlangSowTransaction({ state: state(), now, display: undefined, growth: undefined });
    const harvest = executeOwnerHarvest0051({
      state: { land: plain.land, warehouse: plain.warehouse, missions: plain.missions },
      firstFarmEnteredAt: enteredAt, now: plain.land.maturesAt!,
    });
    expect(harvest.creditedQuantity).toBe(20);
    expect(readLinlangYieldCarry(harvest.warehouse as LinlangYieldWarehouse, 1)).toEqual({ hundredths: 0, halfHundredth: 0 });
  });

  it("credits the identical bonus through the legacy owner harvest path", () => {
    const plantedAt = now;
    const maturesAt = now + 4 * 60 * 60 * 1000;
    const base = state();
    const warehouse = stampLinlangYieldBatch(
      { ...base.warehouse, seeds: { ...base.warehouse.seeds, 1: 0 } }, 1, plantedAt, 40,
    );
    const result = executeOwnerHarvestTransaction({
      state: {
        land: { ...base.land, lifecycle: "GROWING", plantedQuantity: 20, plantedAt, maturesAt },
        warehouse, missions: base.missions,
      },
      firstFarmEnteredAt: enteredAt, now: maturesAt,
    });
    // 20 base crops plus the 20% bonus on the same raw quantity, credited once.
    expect(result.creditedQuantity).toBe(24);
    expect(readLinlangYieldCarry(result.warehouse as LinlangYieldWarehouse, 1))
      .toEqual({ hundredths: 0, halfHundredth: 0 });
  });
});


it("preserves both exact sow stamps, consumes only without waiver, and never rerolls an illegal re-sow", () => {
 const input=state();
 const args={state:input,now,display:"1",growth:"1",additiveHarvest:true,lockLinlangYield:true};
 let draws=0;
 const free=executeLinlangSowTransaction({...args,waiveSeedDebit:()=>{draws++;return true;}});
 expect(free.warehouse.seeds[1]).toBe(40);
 expect((free.warehouse as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1]).toEqual({plantedAt:now,halfPercentUnits:8});
 expect(free.warehouse).toMatchObject({harvestSettlementV1:{batchByLand:{1:{plantedAt:now}}}});
 expect(executeLinlangSowTransaction(args).warehouse.seeds[1]).toBe(20);
 expect(()=>executeLinlangSowTransaction({...args,state:free,waiveSeedDebit:()=>{draws++;return true;}})).toThrow("LAND_NOT_EMPTY");
 expect(draws).toBe(1);
});
