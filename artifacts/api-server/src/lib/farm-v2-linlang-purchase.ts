// Isolated server-side planner for the approved SERIES 1–5 catalogue.
// Never call directly from an HTTP handler without the existing authenticated,
// idempotent wallet transaction and persisted warehouse lock. No DB or API I/O.
import {LINLANG_SERIES_ITEMS,linlangCanPurchase,linlangCollectionPoints} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import {RELEASED_DECOR} from "../../../qiankun-farm/src/game/v2/decorCatalog";
import type {WorkshopState} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
const catalogue=new Map(LINLANG_SERIES_ITEMS.map(item=>[item.id,item]));
const previous=new Map(RELEASED_DECOR.map(item=>[item.id as string,item]));
function validReceipt(receipts:Readonly<Record<string,unknown>>,id:string){
  const value=receipts[id];
  return Object.hasOwn(receipts,id)&&typeof value==="number"&&Number.isSafeInteger(value)&&value>0;
}
// Collection score is derived from permanent receipts; it is not currency
// and is not added to the established first-discovery coin reward.
export function linlangCollectedPoints(receipts:Readonly<Record<string,unknown>>):number{
  return LINLANG_SERIES_ITEMS.reduce((sum,item)=>sum+(validReceipt(receipts,item.id)?linlangCollectionPoints(item.price):0),0);
}
export function planLinlangPurchase(before:WorkshopState,catalogId:string,assetId:string,now:number){
  const item=catalogue.get(catalogId);
  if(!item)throw new Error("DECOR_NOT_RELEASED");
  if(typeof assetId!=="string"||!assetId.trim()||!Number.isSafeInteger(now)||now<=0)throw new Error("INVALID_LINLANG_PURCHASE");
  if(before.decor.some(asset=>asset.id===assetId)||before.limitedDecor?.some(asset=>asset.id===assetId)||before.pots.some(asset=>asset.id===assetId))throw new Error("LINLANG_ASSET_ID_CONFLICT");
  if(Object.hasOwn(before.decorGallery,catalogId)&&!validReceipt(before.decorGallery,catalogId))throw new Error("INVALID_LINLANG_RECEIPT");
  if(!linlangCanPurchase(catalogId,before.decorGallery))throw new Error("LINLANG_SERIES_LOCKED");
  // Prior SKU purchase rights/limitations stay unchanged. New SKUs are
  // single-owned in this candidate, pending integration acceptance.
  if(!previous.get(catalogId)?.repeatable&&before.decor.some(asset=>asset.catalogId===catalogId))throw new Error("DECOR_ALREADY_OWNED");
  const state=structuredClone(before);
  const first=!validReceipt(state.decorGallery,catalogId);
  if(first)state.decorGallery[catalogId]=now;
  state.decor.push({id:assetId,catalogId,slot:null,acquiredAt:now});
  // Keep the existing API planner settlement contract, including its 30-coin
  // first discovery reward. The exact catalogue price is the gross debit.
  return {state,cost:item.price,reward:first?30:0,referenceId:`${catalogId}:${first?1:0}`};
}
