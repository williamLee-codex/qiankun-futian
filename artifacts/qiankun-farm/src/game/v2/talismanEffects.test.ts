import { expect, it } from "vitest";
import { executeTalismanHarvest, nextFarmProtectionExpiry } from "./talismanEffects";
import { createInitialLandEntities } from "./landRuntime";
import { createMissionState } from "./missionRuntime";
import type { FarmWarehouse } from "./warehouseRuntime";

const now=Date.parse("2026-12-08T06:00:00Z");
const empty={1:0,2:0,3:0,4:0,5:0,6:0};
const warehouse={seeds:empty,crops:empty} as FarmWarehouse;
const land={...createInitialLandEntities()[0]!,lifecycle:"GROWING" as const,plantedQuantity:5,plantedAt:now-60_000,maturesAt:now+720_000};
const args={state:{land,warehouse,missions:createMissionState(now)},firstFarmEnteredAt:now-1000,now};

it("instantly harvests a growing plot into the owner warehouse and clears the plot", () => {
 const result=executeTalismanHarvest({...args,kind:"instant_harvest"});
 expect(result.land.lifecycle).toBe("EMPTY");
 expect(result.warehouse.crops[1]).toBe(30);
 expect(result.creditedQuantity).toBe(30);
});

it("adds one original batch outside the six-times harvest multiplier", () => {
 const result=executeTalismanHarvest({...args,state:{...args.state,land:{...land,lifecycle:"MATURE"}},kind:"double_harvest"});
 expect(result.creditedQuantity).toBe(35);
 expect(result.warehouse.crops[1]).toBe(35);
});

it("fails before harvest for a double charm on a growing plot or an instant charm on empty or locked soil", () => {
 expect(()=>executeTalismanHarvest({...args,kind:"double_harvest"})).toThrow("LAND_NOT_HARVESTABLE");
 for(const lifecycle of ["EMPTY","LOCKED"] as const) {
  expect(()=>executeTalismanHarvest({...args,state:{...args.state,land:{...land,lifecycle}},kind:"instant_harvest"})).toThrow("LAND_NOT_HARVESTABLE");
 }
});

it("extends farm-wide protection from the later of now and the prior expiry", () => {
 expect(nextFarmProtectionExpiry(now,null)).toBe(now+3_600_000);
 expect(nextFarmProtectionExpiry(now,now-1)).toBe(now+3_600_000);
 expect(nextFarmProtectionExpiry(now,now+1_800_000)).toBe(now+5_400_000);
});
