import {expect,it} from "vitest";
import {farmDoubleHarvestEligibleLandIds} from "./farmDoubleHarvestTarget";
it("lists only eligible unarmed crops on the first five fields", () => {
  expect(farmDoubleHarvestEligibleLandIds([
    {id:5,unlocked:true,state:"ready",plantCount:3},
    {id:4,unlocked:true,state:"growing",plantCount:10},
    {id:3,unlocked:true,state:"ready",plantCount:4},
    {id:2,unlocked:false,state:"growing",plantCount:3},
    {id:1,unlocked:true,state:"ready",plantCount:0},
    {id:0,unlocked:true,state:"growing",plantCount:5},
  ],[4])).toEqual([1,5]);
});
it("returns no targets for an already armed crop or an empty first five", () => {
  expect(farmDoubleHarvestEligibleLandIds([
    {id:0,unlocked:true,state:"ready",plantCount:5},
    {id:5,unlocked:true,state:"ready",plantCount:5},
  ],[1])).toEqual([]);
});
