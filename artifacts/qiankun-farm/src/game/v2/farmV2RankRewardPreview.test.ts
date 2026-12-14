import { describe, expect, it } from "vitest";
import { lookupRankRewardPreview, previewForCurrentStanding } from "./farmV2RankRewardPreview";
import type { RankBoardRead } from "./farmV2RankReadContract";

const board: RankBoardRead = {
  kind:"week",board:"social",scale:1,
  period:{key:"test",startsAt:"2026-12-01",endsAt:"2026-12-08",settled:false},history:[],
  slots:[{place:6,minimum:"1300",score:"1400",mine:true,vacant:false}],
  personal:{place:6,score:"1400",toMinimum:"0",toPrevious:null,toFirst:"600",remainingSeconds:3600},
};

describe("display-only rank reward preview from the canonical SQL recipe",()=>{
  it("preserves the approved 37.5 to 38 rounding and exact item quantity",()=>{
    expect(lookupRankRewardPreview("week","social",6)).toEqual({coins:38,items:{farmProtection:5},limited:null});
  });
  it("does not invent excluded weekly practice or unsupported rank ranges",()=>{
    expect(lookupRankRewardPreview("week","practice",1)).toBeNull();
    expect(lookupRankRewardPreview("week","social",11)).toBeNull();
    expect(lookupRankRewardPreview("season","total",21)).toBeNull();
    expect(lookupRankRewardPreview("season","total",1)?.limited).toBe("神");
  });
  it("shows a forecast only for the current viewer in an actual qualified seat",()=>{
    expect(previewForCurrentStanding(board)?.coins).toBe(38);
    expect(previewForCurrentStanding({...board,period:{...board.period!,settled:true}})).toBeNull();
    expect(previewForCurrentStanding({...board,period:null})).toBeNull();
    expect(previewForCurrentStanding({...board,slots:board.slots.map(s=>({...s,mine:false}))})).toBeNull();
    expect(previewForCurrentStanding({...board,personal:{...board.personal,place:null}})).toBeNull();
    expect(previewForCurrentStanding({...board,slots:board.slots.map(s=>({...s,minimum:"1500"}))})).toBeNull();
  });
});

it("names existing Spring limited scenery only from the exact immutable eligible season key",async()=>{
 const {rankRewardPreviewDisplay}=await import("./farmV2RankRewardPreview");
 const spring={kind:"season",board:"total",period:{key:"2027-Q1",startsAt:"2027-01-01",endsAt:"2027-04-01",settled:false}} as const;
 const gold=lookupRankRewardPreview("season","total",1)!;
 expect(rankRewardPreviewDisplay(gold,spring).at(-1)).toEqual({name:"2027.春・回春神樹（神品限定陳設）",quantity:1});
 expect(rankRewardPreviewDisplay(gold,{...spring,period:{...spring.period,key:"2027-Q2"}}).at(-1)).toEqual({name:"神品限定陳設",quantity:1});
 expect(rankRewardPreviewDisplay(gold,{...spring,period:{...spring.period,key:"2027-q1"}}).at(-1)).toEqual({name:"神品限定陳設",quantity:1});
 expect(rankRewardPreviewDisplay(gold,{...spring,kind:"week"}).at(-1)).toEqual({name:"神品限定陳設",quantity:1});
 expect(rankRewardPreviewDisplay(gold,{...spring,period:{...spring.period,settled:true}}).at(-1)).toEqual({name:"神品限定陳設",quantity:1});
 expect(rankRewardPreviewDisplay(gold,{...spring,period:null}).at(-1)).toEqual({name:"神品限定陳設",quantity:1});
});
it("matches all twelve canonical Spring names without changing rank amounts",async()=>{
 const {rankRewardPreviewDisplay}=await import("./farmV2RankRewardPreview");
 const brackets=[
  ["total",1,800,"回春神樹"],["total",2,640,"星辰仙儀"],["total",4,320,"春華玉燈"],
  ["collection",1,400,"紫藤仙廊"],["collection",2,320,"春華玉瓶"],
  ["harvest",1,300,"春泉玉池"],["income",1,300,"春雨仙壺"],["spirit_plant",1,300,"春蘭玉盞"],
  ["aura",1,300,"青竹玉屏"],["social",1,500,"雙燕迎春"],["merit",1,300,"百花仙庭"],["practice",1,300,"春山畫卷"]
 ] as const;
 const period={key:"2027-Q1",startsAt:"2027-01-01",endsAt:"2027-04-01",settled:false};
 for(const [board,place,coins,ornament] of brackets){
  const r=rankRewardPreviewDisplay(lookupRankRewardPreview("season",board,place)!,{kind:"season",board,period});
  expect(r[0]).toEqual({name:"金幣",quantity:coins});
  expect(r.at(-1)?.name).toContain("2027.春・"+ornament);
 }
});
