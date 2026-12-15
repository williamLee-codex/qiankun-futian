import {describe,it,expect} from "vitest";
import {planLinlangPurchase,linlangCollectedPoints} from "./farm-v2-linlang-purchase";
import {LINLANG_SERIES_ITEMS} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import {RELEASED_DECOR} from "../../../qiankun-farm/src/game/v2/decorCatalog";
import type {WorkshopState} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
const fresh=():WorkshopState=>({pots:[],decor:[],potGallery:{},decorGallery:{},materials:{蘊靈砂:2,九霄玉髓:3},
  limitedDecor:[{id:"limited",name:"限定陳設",source:"peak",acquiredAt:1}],limitedDecorDisplayId:"limited",petFood:5});
describe("Linlang server purchase planner (not yet connected to production)",()=>{
  it("acquires all fifty with exact prices, cumulative points and preserved unrelated state",()=>{
    const initial=fresh(); let state=initial,cost=0,reward=0;
    for(const [index,item] of LINLANG_SERIES_ITEMS.entries()){
      const p=planLinlangPurchase(state,item.id,"instance-"+index,100+index);
      expect(p.cost).toBe(item.price);expect(p.reward).toBe(30);
      expect(p.referenceId).toBe(item.id+":1");
      expect(p.state.decor.at(-1)).toEqual({id:"instance-"+index,catalogId:item.id,slot:null,acquiredAt:100+index});
      expect(p.state.decorGallery[item.id]).toBe(100+index);
      expect(p.state.limitedDecor).toEqual(initial.limitedDecor);
      expect(p.state.limitedDecorDisplayId).toBe("limited");
      expect(p.state.petFood).toBe(5);
      expect(p.state.materials).toEqual(initial.materials);
      state=p.state;cost+=p.cost;reward+=p.reward;
    }
    expect(cost).toBe(1658400);expect(reward).toBe(1500);
    expect(linlangCollectedPoints(state.decorGallery)).toBe(85881);
    expect(state.decor).toHaveLength(50);
    expect(initial).toEqual(fresh());
  });
  it("rejects future purchases before eight distinct valid previous receipts; no state changes",()=>{
    const state=fresh();
    for(let i=1;i<=7;i++)state.decorGallery["DF"+String(i).padStart(3,"0")]=i;
    state.decorGallery.DF008=0;state.decorGallery.DF999=8;
    const before=structuredClone(state);
    expect(()=>planLinlangPurchase(state,"DF019","new",100)).toThrow("LINLANG_SERIES_LOCKED");
    expect(state).toEqual(before);
    state.decorGallery.DF008=8;
    expect(planLinlangPurchase(state,"DF019","new",100).cost).toBe(19888);
  });
  it("preserves existing repeatability and first receipt reward",()=>{
    for(const c of RELEASED_DECOR){
      const p=planLinlangPurchase(fresh(),c.id,"one",100);
      expect(p.cost).toBe(c.price);
      if(c.repeatable){
        const again=planLinlangPurchase(p.state,c.id,"two",200);
        expect(again.reward).toBe(0);expect(again.state.decorGallery[c.id]).toBe(100);
        expect(again.referenceId).toBe(c.id+":0");expect(again.state.decor).toHaveLength(2);
      }else expect(()=>planLinlangPurchase(p.state,c.id,"two",200)).toThrow("DECOR_ALREADY_OWNED");
    }
  });
  it("does not grant duplicate new items, duplicate asset IDs, unknown IDs, or invalid receipts",()=>{
    let state=fresh();
    for(let i=1;i<=8;i++)state=planLinlangPurchase(state,"DF"+String(i).padStart(3,"0"),"a"+i,i).state;
    state=planLinlangPurchase(state,"DF019","future",100).state;
    expect(()=>planLinlangPurchase(state,"DF019","future2",101)).toThrow("DECOR_ALREADY_OWNED");
    expect(()=>planLinlangPurchase(state,"DF001","future",101)).toThrow("LINLANG_ASSET_ID_CONFLICT");
    expect(()=>planLinlangPurchase(state,"DF051","next",101)).toThrow("DECOR_NOT_RELEASED");
    expect(()=>planLinlangPurchase(state,"DF001","next",0)).toThrow("INVALID_LINLANG_PURCHASE");
    expect(linlangCollectedPoints({DF001:1,DF002:0,DF003:-1,DF050:5,DF999:5})).toBe(3378);
  });
});
