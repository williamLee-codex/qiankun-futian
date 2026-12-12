import {expect,it} from "vitest";
import {readFarmHarvestCarryOverview} from "./farmHarvestCarryOverview";
const fields=[1,2,3,4,5,6].map(id=>({id,carry:id===1?48:0,nextMs:14400000,exactPlants:1848,
  planter:{growth:0,harvest:1},nonNewbie:{growth:20,harvest:16},spirit:0}));
it("accepts the correct overview and keeps paused fractions without speculative data",()=>{
  expect(readFarmHarvestCarryOverview({active:true,fields})?.fields[0]?.exactPlants).toBe(1848);
  expect(readFarmHarvestCarryOverview({active:false,fields})?.fields[0]).toEqual({id:1,carry:48});
});
it("rejects missing, duplicated or inconsistent cells",()=>{
  for(const value of [undefined,{active:true,fields:fields.slice(1)},{active:true,fields:[...fields.slice(0,5),fields[0]]},
    {active:true,fields:fields.map(c=>({...c,carry:100}))},{active:true,fields:fields.map(c=>({...c,exactPlants:-1}))}])
    expect(readFarmHarvestCarryOverview(value)).toBeNull();
});
