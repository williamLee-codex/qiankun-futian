import {expect,it} from "vitest";
import {planLinlangDisplay,verifiedLinlangDisplayBonus,linlangOrdinarySlots,type LinlangState} from "./farm-v2-linlang-display";
import {LINLANG_SERIES_ITEMS} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
const fresh=():LinlangState=>({pots:Array.from({length:6},(_,i)=>({id:"p"+i,species:(i+1) as 1|2|3|4|5|6,grade:"神",displayed:true,acquiredAt:1})),decor:[],potGallery:{},decorGallery:{},materials:{蘊靈砂:0,九霄玉髓:0},limitedDecor:[{id:"limit",name:"限定",source:"peak",acquiredAt:1}],limitedDecorDisplayId:"limit"});
function all(){
 let s=fresh();
 for(const [i,item] of LINLANG_SERIES_ITEMS.entries())s=planLinlangDisplay(s,{kind:"buyDecor",catalogId:item.id},"a"+i,i+2,true).state;
 return s;
}
it("opens existing slots at their exact deployed thresholds in both modes",()=>{
 for(const aura of [0,19,20,39,40,59,60,79,80,99,100,120]){
  expect(linlangOrdinarySlots(aura,true)).toBe(Math.min(5,Math.floor(aura/20)));
  expect(linlangOrdinarySlots(aura,false)).toBe(Math.min(5,Math.floor(aura/20)+1));
 }
});
it("supports all fifty, auto selection, manual swap, none mode, and preserves limited slot",()=>{
 const before=all();
 const auto=planLinlangDisplay(before,{kind:"setDecorMode",mode:"auto"},"unused",200,true).state;
 expect(auto.decor.filter(d=>d.slot!==null).map(d=>d.catalogId)).toEqual(["DF046","DF047","DF048","DF049","DF050"]);
 expect(verifiedLinlangDisplayBonus(auto,true)).toEqual({speedPct:20,yieldPct:20,salePct:20});
 const manual=planLinlangDisplay(auto,{kind:"placeDecor",decorId:"a0",slot:1},"unused",201,true).state;
 expect(manual.decorMode).toBe("manual");
 expect(verifiedLinlangDisplayBonus(manual,true)).toEqual({speedPct:16.5,yieldPct:16.5,salePct:16.5});
 expect(planLinlangDisplay(manual,{kind:"setDecorMode",mode:"none"},"unused",202,true).state.decor.every(d=>d.slot===null)).toBe(true);
 expect(manual.limitedDecorDisplayId).toBe("limit");
 expect(manual.limitedDecor).toEqual(before.limitedDecor);
 expect(before.decor.every(d=>d.slot===null)).toBe(true);
});
it("rejects ordinary sixth slot, locked positions, invalid modes and missing ownership",()=>{
 const before=all();
 expect(()=>planLinlangDisplay(before,{kind:"placeDecor",decorId:"a0",slot:6},"x",200,false)).toThrow("DECOR_SLOT_INCOMPATIBLE");
 expect(()=>planLinlangDisplay(before,{kind:"placeDecor",decorId:"a0",slot:6},"x",200,true)).toThrow("INVALID_DECOR_SLOT");
 expect(()=>planLinlangDisplay({...before,pots:[]},{kind:"placeDecor",decorId:"a0",slot:1},"x",200,true)).toThrow("DECOR_SLOT_LOCKED");
 expect(()=>planLinlangDisplay(before,{kind:"setDecorMode",mode:"auto"},"x",200,false)).toThrow("FARM_COLLECTION_DISPLAY_DISABLED");
 expect(()=>planLinlangDisplay(before,{kind:"placeDecor",decorId:"limit",slot:1},"x",200,true)).toThrow("DECOR_NOT_OWNED");
});
it("reduces bonus on removal and when aura falls; receipt and SKU duplicate protections",()=>{
 const before=all();
 const auto=planLinlangDisplay(before,{kind:"setDecorMode",mode:"auto"},"x",200,true).state;
 expect(verifiedLinlangDisplayBonus({...auto,pots:[]},true).speedPct).toBe(0);
 const removed=planLinlangDisplay(auto,{kind:"placeDecor",decorId:"a49",slot:null},"x",201,true).state;
 expect(verifiedLinlangDisplayBonus(removed,true).speedPct).toBe(16);
 const noReceipt=structuredClone(removed);delete noReceipt.decorGallery.DF049;
 expect(verifiedLinlangDisplayBonus(noReceipt,true).speedPct).toBe(12);
});
it("never awards bonuses for virtual auto placements or malformed occupied slots",()=>{
 const before=all();
 expect(verifiedLinlangDisplayBonus({...before,decorMode:"auto"},true).speedPct).toBe(0);
 const s=planLinlangDisplay(before,{kind:"placeDecor",decorId:"a0",slot:1},"x",200,true).state;
 expect(verifiedLinlangDisplayBonus(s,true).speedPct).toBe(.5);
 const duplicate=structuredClone(s);duplicate.decor[1].slot=1;
 expect(verifiedLinlangDisplayBonus(duplicate,true).speedPct).toBe(0);
});
