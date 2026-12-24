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

it("keeps workshop materials in the warehouse and leaves the reserved cave category empty", () => {
  const materials={"蘊靈砂":3,"九霄玉髓":2};
  const source={workshop:{...warehouse.workshop,materials,formations:[{id:"FORMATION_PREMIUM_V2"}]}} as unknown as WorkshopWarehouse;
  const result=treasureBagSlots(source,"/",{farm_protection_1h:8,double_harvest:5,instant_harvest:3});
  expect(result.items.filter(item=>item.category==="洞府")).toEqual([]);
  expect(result.items.map(item=>item.name)).not.toContain("蘊靈砂");
  expect(result.items.map(item=>item.name)).not.toContain("九霄玉髓");
  expect(result.items.find(item=>item.id==="formation-FORMATION_PREMIUM_V2")?.category).toBe("道具");
  expect(source.workshop?.materials).toEqual(materials);
});

it("uses the exact approved framed reward images with the deployment base path", () => {
  const result=treasureBagSlots(warehouse,"/farm-v2/",{farm_protection_1h:8,double_harvest:5,instant_harvest:3});
  expect(result.items.map(item=>item.icon)).toEqual([
    "/farm-v2/images/farm/items/farm-protection-1h.webp",
    "/farm-v2/images/farm/items/double-harvest.webp",
    "/farm-v2/images/farm/items/instant-harvest.webp",
  ]);
  expect(result.items.every(item=>!item.symbol)).toBe(true);
});

it("shows granted upgrade charms as owned but unavailable independently from the farm charm gate", () => {
  const result=treasureBagSlots(warehouse,"/",{farm_protection_1h:0,double_harvest:0,instant_harvest:0,usable:true,yellow_upgrade:2,mystic_upgrade:1});
  expect(result.items.map(({id,quantity,description})=>({id,quantity,description}))).toEqual([
    {id:"yellow_upgrade",quantity:2,description:"尚未開放使用。已領取的數量保留。"},
    {id:"mystic_upgrade",quantity:1,description:"尚未開放使用。已領取的數量保留。"},
  ]);
});

it("separates all approved upgrades from the random voucher and shows Earth only if owned", () => {
  const stock={farm_protection_1h:0,double_harvest:0,instant_harvest:0,yellow_upgrade:1,mystic_upgrade:2,earth_upgrade:3,random_yellow_pot:4,planterUpgradeUsable:true};
  const result=treasureBagSlots(warehouse,"/",stock);
  expect(result.items.map(({id,quantity})=>[id,quantity])).toEqual([["random_yellow_pot",4],["yellow_upgrade",1],["mystic_upgrade",2],["earth_upgrade",3]]);
  expect(result.items.find(item=>item.id==="yellow_upgrade")?.description).toContain("黃級盆栽升為同品種的玄級");
  expect(result.items.find(item=>item.id==="mystic_upgrade")?.description).toContain("玄級盆栽升為同品種的地級");
  expect(result.items.find(item=>item.id==="earth_upgrade")?.description).toContain("地級盆栽升為同品種的天級");
  expect(result.items.find(item=>item.id==="earth_upgrade")?.detail?.source).toBeUndefined();
  expect(result.items.find(item=>item.id==="earth_upgrade")?.icon).toBe("/images/farm/items/earth-upgrade.webp");
  expect(treasureBagSlots(warehouse,"/",{...stock,earth_upgrade:0}).items.some(item=>item.id==="earth_upgrade")).toBe(false);
});

it("always names the synthesis interface in owned charm instructions, including before writes are opened", () => {
  const stock={farm_protection_1h:0,double_harvest:0,instant_harvest:0,yellow_upgrade:1,mystic_upgrade:2,mysticUpgradeUsable:true};
  const result=treasureBagSlots(warehouse,"/",stock);
  for(const item of result.items) expect(item.detail?.use).toContain("盆栽合成");
  expect(result.items[0].detail?.use).toContain("黃級");
  expect(result.items[1].detail?.use).toContain("玄級");
});
