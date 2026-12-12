import { describe, expect, test } from "vitest";
import * as cave from "./caveDecorPlacement";
import { treasureBagSlots } from "./treasureBagInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";

const assignments = [
  ["珍藏",2,"珍","春華玉瓶","01"],
  ["天道總榜",4,"珍","春華玉燈","02"],
  ["功德",1,"珍","百花仙庭","03"],
  ["天道總榜",1,"神","回春神樹","04"],
  ["福田收入",1,"珍","春雨仙壺","05"],
  ["靈韻",1,"珍","青竹玉屏","06"],
  ["靈植",1,"珍","春蘭玉盞","07"],
  ["珍藏",1,"仙","紫藤仙廊","08"],
  ["福田收成",1,"珍","春泉玉池","09"],
  ["勤修",1,"珍","春山畫卷","10"],
  ["天道總榜",2,"仙","星辰仙儀","11"],
  ["仙緣活躍",1,"珍","雙燕迎春","12"],
] as const;
const award = (a:(typeof assignments)[number],i=1,period="2027-Q1")=>({
  id:"rank-mail:aa120000-0000-4000-8000-"+String(i).padStart(12,"0"), name:`${period}・${a[0]}・季榜 第 ${a[1]} 名・${a[2]}品限定陳設`,
  acquiredAt:new Date("2027-04-01T08:00:00+08:00").getTime(),source:"rank"
});
const state=(records:ReturnType<typeof award>[], selected=records[0]?.id)=>({workshop:{
  decor:[],formations:[],petFood:0,limitedDecor:records,limitedDecorDisplayId:selected,
}}) as WorkshopWarehouse;
const artworks="/futian/images/farm/season-limited/2027-spring/";

describe("approved spring award artwork on already-owned 0025 receipts",()=>{
 test("all twelve assignments map to exact distinct owned cave and bag artwork",()=>{
  const full=assignments.map((a,i)=>award(a,i+1));
  const mapped=new Set();
  for(const [i,a] of assignments.entries()){
   const w=state(full,full[i]?.id);
   expect(cave.caveDecorLabel(w,6)).toBe(a[3]);
   expect(cave.caveDecorArtwork(w,6)).toEqual({path:expect.stringMatching(new RegExp("/season-limited/2027-spring/"+a[4]+".webp$")),grade:a[2]+"品"});
   expect(cave.caveDecorArtwork(w,1)).toBeUndefined();
   expect(cave.caveDecorArtwork(w,6,"/farm-v2/")?.path).toBe("/farm-v2/images/farm/season-limited/2027-spring/"+a[4]+".webp");
   expect(cave.caveDecorChoices(w,6)).toHaveLength(11);
   mapped.add(cave.caveDecorArtwork(w,6)?.path);
  }
  expect(mapped.size).toBe(12);
  expect(treasureBagSlots(state(full),"/futian/").items).toEqual(assignments.map((x,i)=>expect.objectContaining({
    id:`limited-${full[i]?.id}`,name:x[3],category:"洞府",quantity:1,icon:artworks+x[4]+".webp",
  })));
 });
 test("does not use current date, another season, weekly receipts, unverifiable items or phantom selections",()=>{
  const a=award(assignments[0]);
  expect(cave.caveDecorLabel(state([{...a,acquiredAt:Date.parse("2079-01-01T00:00:00Z")}]),6)).toBe("春華玉瓶");
  for(const bad of [award(assignments[0],1,"2027-Q2"),award(assignments[0],1,"2028-Q1"),{...a,source:"peak"},
    {...a,name:a.name.replace("季榜","週榜")},{...a,id:"manual"},{...a,name:a.name.replace("珍品","神品")},{...a,name:"春華玉瓶"}]){
   expect(cave.caveDecorArtwork(state([bad]),6)).toBeUndefined();
   expect(treasureBagSlots(state([bad]),"/futian/").items).toHaveLength(0);
   expect(cave.caveDecorLabel(state([bad]),6)).toBe(bad.name);
  }
  expect(cave.caveDecorArtwork(state([a],"unowned"),6)).toBeUndefined();
  expect(cave.caveDecorArtwork(state([a,{...a}]),6)).toBeUndefined();
  expect(treasureBagSlots(state([a,{...a}]),"/futian/").items).toHaveLength(0);
 });
 test("repeated names for separate legitimate wins remain distinct, peak art stays unchanged",()=>{
  const a=award(assignments[0]);
  const b={...a,id:award(assignments[0],2).id,name:a.name.replace("第 2 名","第 3 名")};
  const peak={id:"peak-fixture",name:"乾坤豐穰鼎",source:"peak",acquiredAt:1};
  const w=state([a,b,peak],peak.id);
  expect(cave.caveDecorArtwork(w,6)?.path).toContain("/peak-limited/");
  const bag=treasureBagSlots(w,"/").items;
  expect(bag.map(x=>x.name)).toEqual(["春華玉瓶","春華玉瓶","乾坤豐穰鼎"]);
  expect(new Set(bag.map(x=>x.id)).size).toBe(3);
 });
});
