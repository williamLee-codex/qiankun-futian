import {describe,expect,it} from "vitest";
import {LINLANG_CATALOG,LINLANG_TOTAL,linlangDiscovery,linlangArtwork,ownedLinlangArtwork} from "./linlangCatalog";
import {DECOR_CATALOG,RELEASED_DECOR} from "./decorCatalog";
import {caveDecorArtwork,caveDecorChoices} from "./caveDecorPlacement";
import {treasureBagSlots} from "./treasureBagInventory";
import {planWorkshopMutation,type WorkshopWarehouse} from "./workshopRuntime";

const names=["青石蒲團","素木茶案","青竹盆景","靈火香爐","青銅仙燈","丹霞葫蘆架","蒼松石景","七弦古琴","紫晶靈簇","青鋒劍架","玄玉書案","桃花靈木","青石流水景","聚靈陣盤","月華奇石","翠竹聽風境","月影靈泉","雲隱仙亭","星軌天儀","蓮華玉池","紫藤花架","琉璃蓮燈","天機星儀","玉露仙醴","瑤光晶簇","萬寶靈匣","天象儀台","靈木寶樹","璇璣天盤","天書卷軸","青玉鶴燈","玄冰靈晶","紫霄劍碑","九宮星盤","太陰月桂","雲瀑石壁","天河浮橋","星河靈泉","九霄仙樹","紫霄凌雲臺","乾坤玉燈","日月雙儀盤","五彩祥雲石","玄天劍陣","九天流霞瀑","太極玄水境","萬象星河圖","乾坤山水境","九霄天門","諸天仙境"];
const released="DF001",held="owned-1";
const warehouse={seeds:{},crops:{},items:{},workshop:{pots:[],materials:{},decorGallery:{DF001:10,DF003:7,DF019:2,DF004:0,DF005:null},
 decor:[{id:held,catalogId:released,acquiredAt:10,slot:1},{id:"pending",catalogId:"DF019",acquiredAt:2,slot:null}],
 limitedDecor:[{id:"award",name:"琳琅仙閣",acquiredAt:15,source:"peak"}],limitedDecorDisplayId:"award"}} as unknown as WorkshopWarehouse;
describe("琳琅閣圖鑑 catalog and owned decoration are separate from commerce",()=>{
 it("maps the exact 50 entries, with no alternative versions counted",()=>{
  expect(LINLANG_TOTAL).toBe(50);
  expect(LINLANG_CATALOG.map(x=>x.name)).toEqual(names);
  for(let i=0;i<LINLANG_TOTAL;i++){
   const id="DF"+String(i+1).padStart(3,"0");
   expect(LINLANG_CATALOG[i]?.id).toBe(id);
   expect(linlangArtwork(id,"/farm-v2/")).toEqual({path:"/farm-v2/images/farm/decor/"+id+".png",embeddedLabel:true});
  }
  expect(linlangArtwork("DF004-alt")).toBeUndefined();
  expect(linlangArtwork("DF051")).toBeUndefined();
 });
 it("preserves existing release terms and never inherits V3 future prices or permits acquisition for pending entries",()=>{
  expect(RELEASED_DECOR).toHaveLength(18);
  expect(LINLANG_CATALOG.filter(x=>x.status==="existing").map(x=>x.id)).toEqual(RELEASED_DECOR.map(x=>x.id));
  expect(DECOR_CATALOG.find(x=>x.id==="DF019")?.name).toBe("白玉蓮燈");
  const snapshot=structuredClone(warehouse);
  for(const x of LINLANG_CATALOG.filter(x=>x.status==="pending")){
   expect(Object.keys(x).sort()).toEqual(["id","name","status"]);
   expect(ownedLinlangArtwork(x.id)).toBeUndefined();
   expect(()=>planWorkshopMutation(warehouse,{kind:"buyDecor",catalogId:x.id},"synthetic",222)).toThrow("DECOR_NOT_RELEASED");
  }
  expect(warehouse).toEqual(snapshot);
 });
 it("counts valid existing first-collection receipts once and ignores unpublished IDs, invalid receipts and peak decor",()=>{
  expect(linlangDiscovery(warehouse)).toEqual(["DF001","DF003"]);
  expect(linlangDiscovery({...warehouse,workshop:undefined})).toBeNull();
 });
 it("adds art only to already-owned ordinary placements, preserves the exact owned ID and keeps peak in its own slot",()=>{
  expect(caveDecorArtwork(warehouse,1)).toMatchObject({path:"/images/farm/decor/DF001.png",embeddedLabel:true});
  expect(caveDecorArtwork(warehouse,6)?.path).toContain("/peak-limited/");
  expect(caveDecorChoices(warehouse,2).map(x=>x.command)).toEqual([{kind:"placeDecor",decorId:held,slot:2}]);
  expect(treasureBagSlots(warehouse,"/").items.find(x=>x.id==="decor-"+held)?.icon).toBe("/images/farm/decor/DF001.png");
  expect(treasureBagSlots(warehouse,"/").items.find(x=>x.id==="decor-pending")?.icon).toBeUndefined();
 });
});
it("exposes future owned art, item name and placement only after both server capability and trusted receipt",()=>{
 const w=structuredClone(warehouse);
 const owned=w.workshop!.decor.find(x=>x.id==="pending")!;
 expect(caveDecorChoices(w,2,"/",true).find(x=>x.item.id==="decor-pending")?.item.name).toBe("星軌天儀");
 expect(treasureBagSlots(w,"/",null,true).items.find(x=>x.id==="decor-pending")?.icon).toBe("/images/farm/decor/DF019.png");
 owned.slot=2;
 expect(caveDecorArtwork(w,2,"/",true)?.path).toBe("/images/farm/decor/DF019.png");
 expect(caveDecorArtwork(w,2,"/")).toBeUndefined();
 delete w.workshop!.decorGallery.DF019;
 expect(caveDecorArtwork(w,2,"/",true)).toBeUndefined();
 expect(treasureBagSlots(w,"/",null,true).items.find(x=>x.id==="decor-pending")?.icon).toBeUndefined();
 expect(caveDecorArtwork(w,6,"/",true)?.path).toContain("/peak-limited/");
});
