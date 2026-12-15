import {expect,it,vi} from "vitest";
import {linlangCollectionRankProof, resolveLinlangCollectionReceipt} from "./farm-v2-linlang-rank-proof";
import {planLinlangPurchase} from "./farm-v2-linlang-purchase";
import {LINLANG_SERIES_ITEMS,linlangCollectionPoints} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import {RELEASED_DECOR} from "../../../qiankun-farm/src/game/v2/decorCatalog";
import {createEmptyFarmWarehouse} from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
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

const legacyItems = new Set<string>(RELEASED_DECOR.map(item=>item.id));
const withWorkshop = (workshop: WorkshopState) => ({...createEmptyFarmWarehouse(),workshop});
it("passes all 18 legacy purchases through the original proof callback unchanged",()=>{
 const legacy=vi.fn(()=>({catalogId:"legacy",assetId:id(1),grossCoins:123,points:456}));
 for(const catalogId of legacyItems){
  const original={
   before:withWorkshop(initial()),
   plan:{warehouse:withWorkshop(initial()),cost:0,reward:0,referenceId:"",rankCollectionAssetId:id(1)},
   command:{kind:"buyDecor",catalogId},
  };
  expect(resolveLinlangCollectionReceipt({capture:"1",original,legacy})).toEqual(legacy.mock.results.at(-1)?.value);
  expect(legacy).toHaveBeenLastCalledWith({...original,assetId:original.plan.rankCollectionAssetId});
 }
 expect(legacy).toHaveBeenCalledTimes(18);
});
it("uses the existing four-field rank receipt for exactly 32 expanded first purchases",()=>{
 const legacy=vi.fn(()=>null);
 let before=initial(), accepted=0;
 for(const [i,item] of LINLANG_SERIES_ITEMS.entries()){
  const assetId=id(i+1), command={kind:"buyDecor",catalogId:item.id};
  const plan=planLinlangPurchase(before,item.id,assetId,i+1);
  if(!legacyItems.has(item.id)){
   const original={
    before:withWorkshop(before),command,
    plan:{...plan,warehouse:withWorkshop(plan.state),linlangExpandedPurchaseV1:true,rankCollectionAssetId:assetId},
   };
   const actual=resolveLinlangCollectionReceipt({capture:"1",original,legacy});
   expect(actual).toEqual({catalogId:item.id,assetId,grossCoins:item.price,points:linlangCollectionPoints(item.price)});
   accepted++;
   expect(resolveLinlangCollectionReceipt({capture:"1",original:{...original,before:withWorkshop(plan.state)},legacy})).toBeNull();
  }
  before=plan.state;
 }
 expect(accepted).toBe(32);
 expect(legacy).not.toHaveBeenCalled();
});
it("requires capture and a trusted saved expanded purchase and asset ID",()=>{
 const legacy=vi.fn(()=>null),assetId=id(111),item=LINLANG_SERIES_ITEMS.find(x=>!legacyItems.has(x.id))!;
 let before=initial();
 for(const [i, prerequisite] of LINLANG_SERIES_ITEMS.slice(0,8).entries()){
  before=planLinlangPurchase(before,prerequisite.id,id(i+1),i+1).state;
 }
 const command={kind:"buyDecor",catalogId:item.id}, plan=planLinlangPurchase(before,item.id,assetId,234);
 const original={before:withWorkshop(before),command,
   plan:{...plan,warehouse:withWorkshop(plan.state),linlangExpandedPurchaseV1:true,rankCollectionAssetId:assetId}};
 for(const capture of ["0",true,undefined]) expect(resolveLinlangCollectionReceipt({capture,original,legacy})).toBeNull();
 expect(resolveLinlangCollectionReceipt({capture:"1",original:{...original,plan:{...original.plan,linlangExpandedPurchaseV1:"true"}},legacy})).toBeNull();
 expect(resolveLinlangCollectionReceipt({capture:"1",original:{...original,plan:{...original.plan,rankCollectionAssetId:undefined}},legacy})).toBeNull();
 expect(resolveLinlangCollectionReceipt({capture:"1",original:{...original,plan:{...original.plan,cost:plan.cost-30}},legacy})).toBeNull();
 expect(legacy).not.toHaveBeenCalled();
});
