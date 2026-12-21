import {describe,expect,it} from "vitest";
import {RELEASED_DECOR} from "./decorCatalog";
import {LINLANG_CATALOG} from "./linlangCatalog";
import {LINLANG_SERIES_ITEMS,linlangCanPurchase,linlangSeriesProgress,linlangDisplayBonus,linlangCollectionPoints} from "./linlangSeriesRules";

const id=(i:number)=>"DF"+String(i).padStart(3,"0");
const receipts=(start:number,count:number)=>Object.fromEntries(Array.from({length:count},(_,i)=>[id(start+i),100+i]));
describe("Approved Linlang 50-item series rules (isolated, not an activation switch)",()=>{
  it("preserves every name and earlier 18 prices; ten items in each series; 15/10/10/15 grades",()=>{
    expect(LINLANG_SERIES_ITEMS.map(x=>x.name)).toEqual(LINLANG_CATALOG.map(x=>x.name));
    expect(LINLANG_SERIES_ITEMS.slice(0,18).map(x=>x.price)).toEqual(RELEASED_DECOR.map(x=>x.price));
    for(let i=1;i<=5;i++)expect(LINLANG_SERIES_ITEMS.filter(x=>x.series===i)).toHaveLength(10);
    expect(["凡品","靈品","仙品","神品"].map(g=>LINLANG_SERIES_ITEMS.filter(x=>x.grade===g).length)).toEqual([15,10,10,15]);
    for(let i=1;i<50;i++)expect(LINLANG_SERIES_ITEMS[i].price).toBeGreaterThan(LINLANG_SERIES_ITEMS[i-1].price);
    expect(LINLANG_SERIES_ITEMS.reduce((n,x)=>n+x.price,0)).toBe(1658400);
  });
  it("keeps previously released purchases available; new series requires eight distinct previous receipts",()=>{
    for(let i=1;i<=18;i++)expect(linlangCanPurchase(id(i),{})).toBe(true);
    for(let series=2;series<=5;series++){
      const prev=(series-2)*10+1;
      const sku=series===2?19:(series-1)*10+1;
      expect(linlangCanPurchase(id(sku),receipts(prev,7))).toBe(false);
      expect(linlangCanPurchase(id(sku),receipts(prev,8))).toBe(true);
      expect(linlangSeriesProgress(series,receipts(prev,8))).toEqual({required:8,collected:8,unlocked:true});
    }
    expect(linlangCanPurchase("DF051",receipts(1,50))).toBe(false);
    expect(linlangCanPurchase("DF019",{...receipts(1,7),DF008:0,DF009:-1,DF010:NaN})).toBe(false);
    expect(linlangCanPurchase("DF021",receipts(11,8))).toBe(true);
  });
  it("calculates existing progressive collection points by gross price, rounded once",()=>{
    expect(linlangCollectionPoints(88)).toBe(9);
    expect(linlangCollectionPoints(1000)).toBe(100);
    expect(linlangCollectionPoints(2000)).toBe(190);
    expect(linlangCollectionPoints(88888)).toBe(3369);
    expect(LINLANG_SERIES_ITEMS.reduce((n,x)=>n+linlangCollectionPoints(x.price),0)).toBe(85881);
  });
  it("only counts five ordinary positions; same SKU once; no sixth or unplaced item",()=>{
    const assets=[{id:"a",catalogId:"DF001",slot:1},{id:"b",catalogId:"DF016",slot:2},{id:"c",catalogId:"DF026",slot:3},{id:"d",catalogId:"DF036",slot:4},{id:"e",catalogId:"DF041",slot:5},{id:"f",catalogId:"DF050",slot:6},{id:"g",catalogId:"DF049",slot:null}];
    expect(linlangDisplayBonus(assets)).toEqual({speedPct:11.5,yieldPct:11.5,salePct:11.5});
    expect(linlangDisplayBonus(assets.map(x=>({...x,catalogId:"DF050"})))).toEqual({speedPct:4,yieldPct:4,salePct:4});
    expect(linlangDisplayBonus(Array.from({length:5},(_,i)=>({id:"d"+i,catalogId:id(36+i),slot:i+1})))).toEqual({speedPct:20,yieldPct:20,salePct:20});
    expect(linlangDisplayBonus([{id:"a",catalogId:"DF051",slot:1},{id:"b",catalogId:"DF050",slot:6}])).toEqual({speedPct:0,yieldPct:0,salePct:0});
  });
});
