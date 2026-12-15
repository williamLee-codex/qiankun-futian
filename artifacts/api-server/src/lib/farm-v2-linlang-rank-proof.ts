// Trusted transaction proof for the expanded 50-item catalogue. Like the
// deployed collection rank proof, this emits a receipt only for the first
// genuine acquired instance. It neither pays currency nor writes the rank DB.
import {LINLANG_SERIES_ITEMS,linlangCollectionPoints} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import type {WorkshopState} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export function linlangCollectionRankProof(input:{
  before:WorkshopState; plan:{state:WorkshopState;cost:number;reward:number;referenceId:string};
  command:{kind:string;catalogId?:string};assetId:string;
}){
  const {before,plan,command,assetId}=input;
  if(!UUID.test(assetId)||command.kind!=="buyDecor")return null;
  const catalog=LINLANG_SERIES_ITEMS.find(d=>d.id===command.catalogId);
  if(!catalog||plan.cost!==catalog.price||plan.reward!==30||plan.referenceId!==catalog.id+":1")return null;
  const next=plan.state;
  if(Object.hasOwn(before.decorGallery,catalog.id)||before.decor.some(d=>d.catalogId===catalog.id||d.id===assetId)||next.decor.length!==before.decor.length+1)return null;
  const copies=next.decor.filter(d=>d.id===assetId||d.catalogId===catalog.id);
  if(copies.length!==1||copies[0].id!==assetId||copies[0].catalogId!==catalog.id||
    !Object.hasOwn(next.decorGallery,catalog.id)||!Number.isSafeInteger(copies[0].acquiredAt)||copies[0].acquiredAt<=0||
    next.decorGallery[catalog.id]!==copies[0].acquiredAt)return null;
  return {catalogId:catalog.id,assetId,grossCoins:catalog.price,points:linlangCollectionPoints(catalog.price)};
}
