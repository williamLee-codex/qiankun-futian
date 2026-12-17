import { describe, expect, it } from "vitest";
import { projectFarmV2BonusSources } from "./farm-v2-bonus-sources";

const actor="10000000-0000-4000-8000-00000000000A";
const friends=Array.from({length:10},(_,i)=>({id:"20000000-0000-4000-8000-"+(i+10).toString(16).padStart(12,"0")}));
describe("0051 authenticated bonus display contract",()=>{
  it.each([[0,0],[4,0],[5,1],[9,1],[10,2]])("projects %i valid confirmed friends with percentage %i, never applying it",(count,percent)=>{
    const selected=friends.slice(0,count);
    const raw=selected.length?[...selected,{id:selected[0].id.toUpperCase()}]:selected;
    expect(projectFarmV2BonusSources(raw,actor)).toEqual({
      fieldBonusSources:{activities:[],friendship:{activeFriendCount:count,applied:false,growthPercent:percent,harvestPercent:percent}},
    });
  });
  it.each([null,{},[{id:"not a UID"}],[{id:actor.toLowerCase()}]])("fails closed when roster membership cannot be trusted (%j)",raw=>{
    expect(()=>projectFarmV2BonusSources(raw,actor)).toThrow("FARM_BONUS_AUTHORITY_UNAVAILABLE");
  });
});
