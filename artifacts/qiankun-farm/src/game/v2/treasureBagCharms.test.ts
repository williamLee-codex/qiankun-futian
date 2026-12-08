import {expect, it} from "vitest";
import {treasureBagSlots} from "./treasureBagInventory";
import type {WorkshopWarehouse} from "./workshopRuntime";

const warehouse={workshop:{decor:[],formations:[],materials:{"蘊靈砂":0,"九霄玉髓":0},petFood:0}} as unknown as WorkshopWarehouse;

it("lists only the authenticated charm balances in the treasure-bag item category", () => {
  const result=treasureBagSlots(warehouse,"/",{farm_protection_1h:8,double_harvest:5,instant_harvest:3});
  expect(result.items.map(({name,quantity,category})=>({name,quantity,category}))).toEqual([
    {name:"農田 1 小時保護符",quantity:8,category:"道具"},
    {name:"收成雙倍符",quantity:5,category:"道具"},
    {name:"靈田瞬收符",quantity:3,category:"道具"},
  ]);
});

it("does not turn an unverified balance into an empty bag or show invalid quantities", () => {
  expect(treasureBagSlots(warehouse,"/",null).unavailable).toBe(true);
  expect(treasureBagSlots(warehouse,"/",{farm_protection_1h:-1,double_harvest:1.5,instant_harvest:0}).items).toEqual([]);
});
