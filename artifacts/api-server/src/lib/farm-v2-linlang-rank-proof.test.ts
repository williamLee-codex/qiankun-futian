import {expect,it} from "vitest";
import {linlangCollectionRankProof} from "./farm-v2-linlang-rank-proof";
import {planLinlangPurchase} from "./farm-v2-linlang-purchase";
import {LINLANG_SERIES_ITEMS,linlangCollectionPoints} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import type {WorkshopState} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
const initial=():WorkshopState=>({pots:[],decor:[],potGallery:{},decorGallery:{},materials:{蘊靈砂:0,九霄玉髓:0}});
const id=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
it("emits exactly fifty first acquisition proofs with the approved gross prices",()=>{
 let before=initial(),pointSum=0;
 for(const [i,item] of LINLANG_SERIES_ITEMS.entries()){
  const assetId=id(i+1),command={kind:"buyDecor",catalogId:item.id};
  const plan=planLinlangPurchase(before,item.id,assetId,i+1);
  const proof=linlangCollectionRankProof({before,plan,command,assetId});
  expect(proof).toEqual({catalogId:item.id,assetId,grossCoins:item.price,points:linlangCollectionPoints(item.price)});
  pointSum+=proof!.points;before=plan.state;
 }
 expect(pointSum).toBe(85881);
});
it("rejects replay, wrong cost, wrong reward, forged asset id or receipt and duplicated instances",()=>{
 const before=initial(),command={kind:"buyDecor",catalogId:"DF001"},assetId=id(1),plan=planLinlangPurchase(before,"DF001",assetId,123);
 const input={before,command,assetId,plan};
 expect(linlangCollectionRankProof({...input,before:plan.state})).toBeNull();
 expect(linlangCollectionRankProof({...input,assetId:"forged"})).toBeNull();
 expect(linlangCollectionRankProof({...input,plan:{...plan,cost:0}})).toBeNull();
 expect(linlangCollectionRankProof({...input,plan:{...plan,reward:0}})).toBeNull();
 const forged=structuredClone(plan);forged.state.decorGallery.DF001=124;
 expect(linlangCollectionRankProof({...input,plan:forged})).toBeNull();
 const duplicate=structuredClone(plan);duplicate.state.decor.push({...duplicate.state.decor[0],id:id(2)});
 expect(linlangCollectionRankProof({...input,plan:duplicate})).toBeNull();
});
