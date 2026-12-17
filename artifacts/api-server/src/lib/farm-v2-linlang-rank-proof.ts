// Trusted transaction proof for the expanded 50-item catalogue. Like the
// deployed collection rank proof, this emits a receipt only for the first
// genuine acquired instance. It neither pays currency nor writes the rank DB.
import {LINLANG_SERIES_ITEMS,linlangCollectionPoints} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import {RELEASED_DECOR} from "../../../qiankun-farm/src/game/v2/decorCatalog";
import {workshopState,type WorkshopState,type WorkshopWarehouse} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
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


type CollectionRankEvidence = {catalogId:string;assetId:string;grossCoins:number;points:number};
type OriginalRankInput = {
  before: WorkshopWarehouse;
  command: {kind:string;catalogId?:string};
  plan: {
    warehouse: WorkshopWarehouse;
    cost: number;
    reward: number;
    referenceId: string;
    rankCollectionAssetId?: string;
    linlangExpandedPurchaseV1?: unknown;
  };
};
const legacyCatalogue = new Set<string>(RELEASED_DECOR.map(d => d.id));

/**
 * Use only at the existing post-settlement receipt attachment step, including
 * journal recovery. The expanded marker belongs to a trusted durable wallet
 * plan created by the guarded purchase path, never to a request body.
 * This only resolves evidence; the existing receipt writer and fence own it.
 */
export function resolveLinlangCollectionReceipt(input: {
  capture: unknown;
  original: OriginalRankInput;
  legacy: (input: OriginalRankInput & {assetId?: string}) => CollectionRankEvidence | null;
}): CollectionRankEvidence | null {
  const {original, capture, legacy}=input;
  const {plan, before, command}=original;
  if(capture!=="1"||command.kind!=="buyDecor"||!command.catalogId)return null;
  const assetId=plan.rankCollectionAssetId;
  if(legacyCatalogue.has(command.catalogId))return legacy({...original,assetId});
  // Once the purchase was accepted and logged, disabling new purchases must
  // not invalidate recovery of its pre-existing settled receipt.
  if(plan.linlangExpandedPurchaseV1!==true||!assetId)return null;
  return linlangCollectionRankProof({
    before:workshopState(before),
    plan:{state:workshopState(plan.warehouse),cost:plan.cost,reward:plan.reward,referenceId:plan.referenceId},
    command,assetId,
  });
}
