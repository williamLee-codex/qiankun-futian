import { describe, expect, it } from "vitest";
import { caveLingyunLightTier, computeCaveLingyun } from "./farm-v2-cave-lingyun";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { planWorkshopMutation, workshopPublicState, type PotAsset, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

const grades = ["黃","玄","地","天","仙","神"] as const;
const matrix = [
  [1,2,3,5,8,12],[1,2,3,5,8,12],[1,2,3,5,8,12],
  [2,4,6,10,16,24],[2,4,6,10,16,24],[3,6,9,15,24,36],
];
const thresholds = [0,20,40,60,80,100];
const potsFrom = (rows: PotAsset[]) => ({workshop:{pots:rows}});
const pot = (species: PotAsset["species"], grade: PotAsset["grade"], displayed = true, id = `pot-${species}-${grade}`): PotAsset =>
  ({id,species,grade,displayed,acquiredAt:1});

describe("server-derived Cave Lingyun", () => {
  const cases = matrix.flatMap((row,i) => row.map((contribution,j) => ({species:(i+1) as PotAsset["species"],grade:grades[j],contribution})));
  it.each(cases)("handles species $species grade $grade with contribution $contribution", ({species,grade,contribution}) => {
    const selected=pot(species,grade);
    const input=potsFrom([selected,pot(species,"神",false,"reserve")]);
    const result=computeCaveLingyun(input);
    expect(result.total).toBe(contribution);
    expect(result.displayed).toHaveLength(6);
    expect(result.displayed[species-1]).toEqual({species,grade,contribution});
    expect(result.displayed.filter(slot=>slot.grade!==null)).toHaveLength(1);
    expect(result.max).toBe(120);
    expect(selected).toEqual(pot(species,grade));
  });
  it.each([[0,0],[99,0],[100,1],[104,1],[105,2],[109,2],[110,3],[114,3],[115,4],[119,4],[120,5]] as const)(
    "uses the approved light boundary at %i", (total,tier) => expect(caveLingyunLightTier(total)).toBe(tier),
  );
  it("reports six slots and the number of additional points at every lock boundary", () => {
    let totals=new Map<number,PotAsset[]>([[0,[]]]);
    for (let i=0;i<matrix.length;i++) {
      const next=new Map(totals);
      for (const [sum,shown] of totals) {
        for (let j=0;j<grades.length;j++) {
          next.set(sum+matrix[i][j], [...shown,pot((i+1) as PotAsset["species"],grades[j])]);
        }
      }
      totals=next;
    }
    for (const total of [0,19,20,39,40,59,60,79,80,99,100,120]) {
      expect(totals.has(total)).toBe(true);
      const result=computeCaveLingyun(potsFrom(totals.get(total)!));
      expect(result.total).toBe(total);
      expect(result.slots).toEqual(thresholds.map((threshold,i)=>({slot:i+1,threshold,unlocked:threshold<=total})));
      expect(result.unlockedCount).toBe(thresholds.filter(n=>n<=total).length);
      expect(result.nextRequired).toBe(total<100 ? thresholds.find(n=>n>total)!-total : null);
    }
  });
  it("keeps actual workshop remove, lower-tier replacement, synthesis and re-unlock consistent", () => {
    const ids=[1,2,3,4,5,6] as const;
    let w: WorkshopWarehouse={...createEmptyFarmWarehouse(),
      workshop:{
        pots:[...ids.map(species=>pot(species,"神")),pot(6,"仙",false),pot(6,"仙",false,"reserve-chaos")],
        decor:[{id:"decor",catalogId:"DF012",slot:6,acquiredAt:1}],potGallery:{},decorGallery:{},
        materials:{蘊靈砂:999,九霄玉髓:999},
      },
    };
    const check=(total:number,unlockedSlots:number)=>{
      const status=computeCaveLingyun(w);
      expect(status.total).toBe(total);
      expect(status.unlockedCount).toBe(unlockedSlots);
      expect(workshopPublicState(w)).toMatchObject({lingyun:total,unlockedSlots});
    };
    check(120,6);
    w=planWorkshopMutation(w,{kind:"removePot",species:6},"remove",2).warehouse;
    check(84,5);
    expect(w.workshop!.decor[0].slot).toBeNull();
    expect(()=>planWorkshopMutation(w,{kind:"placeDecor",decorId:"decor",slot:6},"while-locked",3)).toThrow("DECOR_SLOT_LOCKED");
    w=planWorkshopMutation(w,{kind:"displayPot",potId:"pot-6-仙"},"restore",4).warehouse;
    check(108,6);
    w=planWorkshopMutation(w,{kind:"placeDecor",decorId:"decor",slot:6},"place-again",5).warehouse;
    expect(w.workshop!.decor[0].slot).toBe(6);
    w=planWorkshopMutation(w,{kind:"synthesize",species:6,grade:"神",useDisplayed:true},"higher-tier",6).warehouse;
    check(120,6);
    expect(w.workshop!.decor[0].slot).toBe(6);
    expect(w.workshop!.pots.find(p=>p.id==="higher-tier")).toMatchObject({species:6,grade:"神",displayed:true});
    // Changing to a weaker pot cannot count both entries in a species.
    w={...w,workshop:{...w.workshop!,pots:[...w.workshop!.pots,pot(6,"黃",false)]}};
    w=planWorkshopMutation(w,{kind:"displayPot",potId:"pot-6-黃"},"replace-weaker",7).warehouse;
    check(87,5);
    expect(w.workshop!.decor[0].slot).toBeNull();
  });
  it("fails closed for invalid state and ignores private bonuses or ambiguous duplicate display records", () => {
    for (const data of [null,undefined,false,[],{workshop:{pots:"unknown"}}]) {
      const status=computeCaveLingyun(data);
      expect(status.total).toBe(0);
      expect(status.unlockedCount).toBe(1);
      expect(status.nextRequired).toBe(20);
    }
    const data={total:999,petState:{lingyun:999},workshop:{total:999,pots:[
      {id:"non-canonical",species:0,grade:"神",displayed:true},
      {id:"foreign",species:7,grade:"神",displayed:true},
      {id:"bad",species:1,grade:"bogus",displayed:true},
      {id:"pseudo-display",species:1,grade:"神",displayed:"true"},
      {id:"",species:1,grade:"神",displayed:true},
      pot(2,"神"),pot(2,"地"),pot(4,"神",false),
      pot(3,"神",true,"duplicate-id"),pot(5,"神",true,"duplicate-id"),
      {id:"authentic-legacy",species:6,grade:"黄",displayed:true},
    ]}};
    const status=computeCaveLingyun(data);
    expect(status.total).toBe(3);
    expect(status.displayed.filter(slot=>slot.grade!==null)).toEqual([{species:6,grade:"黃",contribution:3}]);
  });
});
