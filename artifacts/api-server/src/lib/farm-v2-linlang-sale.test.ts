import { describe, expect, it } from "vitest";
import { quoteLinlangCropSale } from "./farm-v2-linlang-sale";
import { NEUTRAL_FORMATION_BONUSES } from "../../../qiankun-farm/src/game/v2/formationEffects";
import type { WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

function warehouse(ids = ["DF001","DF016","DF026","DF036","DF037"], mode: "auto" | "manual" | "none" = "manual"): WorkshopWarehouse {
  return {
    crops: {},
    workshop: {
      pots: ([1,2,3,4,5,6] as const).map(species=>({id:"p"+species,species,grade:"神",displayed:true,acquiredAt:1})),
      decor: ids.map((catalogId,i)=>({id:"d"+i,catalogId,slot:i+1,acquiredAt:2})),
      decorGallery: Object.fromEntries(ids.map(id=>[id,2])),
      potGallery: {},
      materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
      decorMode: mode,
    },
  } as WorkshopWarehouse;
}
const formation = {...NEUTRAL_FORMATION_BONUSES,coinReward:{numerator:115,denominator:100}};
const quote=(w:WorkshopWarehouse,currency:"coins"|"crystals"="coins",display:unknown="1",sale:unknown="1",base=200)=>
  quoteLinlangCropSale({warehouse:w,currency,base,formation,display,sale});

describe("authoritative Linlang crop sale quote",()=>{
  it("adds the ordinary 0.5, 1, 2 and 4 percent bonuses to the existing rate, rounding only once",()=>{
    expect(quote(warehouse())).toBe(253);
    expect(quote(warehouse(["DF001"]),"coins","1","1",13)).toBe(16);
  });
  it("requires both exact gates and never changes crystal sales",()=>{
    const source=warehouse();
    for(const flag of [undefined,0,1,"0","true"," 1 "]) {
      expect(quoteLinlangCropSale({warehouse:source,currency:"coins",base:200,formation,display:flag,sale:"1"})).toBe(230);
      expect(quoteLinlangCropSale({warehouse:source,currency:"coins",base:200,formation,display:"1",sale:flag})).toBe(230);
    }
    expect(quote(source,"crystals")).toBe(200);
  });
  it("uses persisted valid ordinary placements only, excluding duplicate SKUs and limited slots",()=>{
    const source=warehouse(["DF036","DF036","DF001"],"auto");
    source.workshop!.decor[2].slot=6;
    expect(quote(source)).toBe(238);
    source.workshop!.decorGallery={};
    expect(quote(source)).toBe(230);
    expect(quote(warehouse(undefined,"none"))).toBe(230);
  });
  it("has no effect before the confirmed display mode and does not mutate state",()=>{
    const source=warehouse();
    delete source.workshop!.decorMode;
    const witness=structuredClone(source);
    expect(quote(source)).toBe(230);
    expect(source).toEqual(witness);
  });
});
