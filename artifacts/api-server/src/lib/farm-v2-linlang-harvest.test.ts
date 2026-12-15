import { describe, expect, it } from "vitest";
import { settleLinlangHarvestUnits, readLinlangHarvestBatch, stampLinlangHarvestBatch } from "./farm-v2-linlang-harvest";

const settle = (cropHundredths: number, rawQuantity: number, carryHundredths=0, halfHundredth: 0|1=0, linlangHalfPercentUnits=0) =>
  settleLinlangHarvestUnits({cropHundredths,rawQuantity,carryHundredths,halfHundredth,linlangHalfPercentUnits});

describe("exact additive Linlang harvest carry",()=>{
  it("preserves established 18.48→18/18/19 and farmer 51.40→51",()=>{
    let result=settle(1848,14);
    expect(result).toEqual({creditedQuantity:18,carryHundredths:48,halfHundredth:0});
    result=settle(1848,14,result.carryHundredths,result.halfHundredth);
    expect(result).toEqual({creditedQuantity:18,carryHundredths:96,halfHundredth:0});
    expect(settle(1848,14,result.carryHundredths,result.halfHundredth)).toEqual({creditedQuantity:19,carryHundredths:44,halfHundredth:0});
    expect(settle(5140,20)).toEqual({creditedQuantity:51,carryHundredths:40,halfHundredth:0});
  });
  it("preserves old hundredths and adds 0.5% of unboosted crop quantity only",()=>{
    // 20.43 exact legacy yield, 15 raw plants, 0.50 previously carried.
    expect(settle(2043,15,50,0,1)).toEqual({creditedQuantity:21,carryHundredths:0,halfHundredth:1});
    // Neither the older carry nor other additive bonuses are multiplied.
    expect(settle(600,1,99,0,1)).toEqual({creditedQuantity:6,carryHundredths:99,halfHundredth:1});
  });
  it("carries two half-hundredths into one hundredth without a second credit",()=>{
    const a=settle(100,1,99,0,1);
    expect(a).toEqual({creditedQuantity:1,carryHundredths:99,halfHundredth:1});
    expect(settle(100,1,a.carryHundredths,a.halfHundredth,1)).toEqual({creditedQuantity:2,carryHundredths:0,halfHundredth:0});
    expect(settle(100,1,99,1)).toEqual({creditedQuantity:1,carryHundredths:99,halfHundredth:1});
  });
  it.each([1,2,4,8])("handles rate %i exactly after 200 single-plant harvests", rate=>{
    let result={creditedQuantity:0,carryHundredths:0,halfHundredth:0 as 0|1}, paid=0;
    for(let i=0;i<200;i++){
      result=settle(100,1,result.carryHundredths,result.halfHundredth,rate);
      paid+=result.creditedQuantity;
    }
    expect(paid).toBe(200+rate);
    expect(result.carryHundredths).toBe(0);
    expect(result.halfHundredth).toBe(0);
  });
  it("keeps carry local to the field and rejects corrupt numeric inputs",()=>{
    expect(() => settle(100,1,100)).toThrow("FARM_HARVEST_INVALID_CARRY");
    expect(() => settle(100,-1)).toThrow("FARM_HARVEST_INVALID_CARRY");
    expect(() => settle(100,1,0,2 as 0)).toThrow("FARM_HARVEST_INVALID_CARRY");
    expect(() => settle(100,1,0,0,41)).toThrow("FARM_HARVEST_INVALID_CARRY");
  });
  it("does not apply a fresh display bonus to an existing or unstamped batch",()=>{
    const marked=stampLinlangHarvestBatch({plantedAt:100,halfPercentUnits:1});
    expect(readLinlangHarvestBatch(marked,100)).toBe(1);
    expect(readLinlangHarvestBatch(marked,101)).toBe(0);
    expect(readLinlangHarvestBatch(undefined,100)).toBe(0);
    expect(readLinlangHarvestBatch(marked,null)).toBe(0);
    expect(readLinlangHarvestBatch({plantedAt:100,halfPercentUnits:".5"},100)).toBe(0);
  });
});
