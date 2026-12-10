import { expect, it } from "vitest";
import { createFarmerSpiritSchedule } from "./farmerSpiritSchedule";

it("uses only active, ordered history, changes at the captured timestamp and excludes field six", () => {
  const get=createFarmerSpiritSchedule({activeFromMs:100,baseline:null,
    events:[{atMs:110,spirit:{pet:"尋星犬",untilMs:130}},
      {atMs:150,spirit:{pet:"乾坤麒麟",untilMs:200}},
      {atMs:175,spirit:null},
    ]})!;
  expect([99,100,109,110,129,130,150,174,175].map(at=>get(1,at))).toEqual([undefined,0,0,10,10,0,15,15,0]);
  expect(get(5,150)).toBe(15);
  expect(get(6,150)).toBe(0);
});

it("refuses malformed or out-of-order stored evidence instead of replacing it with the current spirit", () => {
  const s = {pet:"尋星犬",untilMs:200};
  expect(createFarmerSpiritSchedule({activeFromMs:100,baseline:s,events:[
    {atMs:140,spirit:null},{atMs:130,spirit:s}]})).toBeUndefined();
  expect(createFarmerSpiritSchedule({activeFromMs:100,baseline:{...s,untilMs:null},events:[]})).toBeUndefined();
  expect(createFarmerSpiritSchedule({activeFromMs:100,baseline:{...s,pet:"噬時諦聽"},events:[]})).toBeUndefined();
});
