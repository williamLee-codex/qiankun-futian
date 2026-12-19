// Approved design 2026-12-15. Isolated rules only: this module does not enable
// purchases, alter the released catalogue, or modify a persisted warehouse.
import {LINLANG_CATALOG} from "./linlangCatalog";
import {RELEASED_DECOR} from "./decorCatalog";
export const LINLANG_ORDINARY_SLOT_LINGYUN = Object.freeze([20, 40, 60, 80, 100] as const);
export type LinlangGrade="凡品"|"靈品"|"仙品"|"神品";
export const LINLANG_SERIES_NAMES=["清雅逸居","靈韻仙居","星華秘境","九霄天境","諸天神境"] as const;
export const LINLANG_SERIES=Object.freeze(LINLANG_SERIES_NAMES.map((name,i)=>Object.freeze({number:i+1,label:`SERIES ${i+1}`,name})));
const futurePrices=[
  19888,20888,
  21888,22888,23888,24888,25888,28888,30888,32888,34888,36888,
  38888,40888,42888,44888,45888,48888,50888,52888,54888,56888,
  58888,62888,66888,68888,72888,76888,78888,82888,85888,88888,
] as const;
function gradeFor(index:number):LinlangGrade {
  return index<15?"凡品":index<25?"靈品":index<35?"仙品":"神品";
}
const amount:Readonly<Record<LinlangGrade,number>>={"凡品":0.5,"靈品":1,"仙品":2,"神品":4};
export const LINLANG_SERIES_ITEMS=Object.freeze(LINLANG_CATALOG.map((entry,i)=>{
  const grade=gradeFor(i);
  return Object.freeze({id:entry.id,name:entry.name,series:Math.floor(i/10)+1,grade,
    price:i<18?RELEASED_DECOR[i].price:futurePrices[i-18],perStatPct:amount[grade],
    grandfathered:i<18});
}));
const byId=new Map(LINLANG_SERIES_ITEMS.map(x=>[x.id,x]));
function hasReceipt(receipts:unknown,id:string):boolean{
  if(!receipts||typeof receipts!=="object"||Array.isArray(receipts)||!Object.hasOwn(receipts,id))return false;
  const value=(receipts as Record<string,unknown>)[id];
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>0;
}
export function linlangSeriesProgress(series:number,receipts:unknown){
  if(!Number.isInteger(series)||series<1||series>5)throw new RangeError("INVALID_LINLANG_SERIES");
  const required=series===1?0:8;
  const collected=series===1?0:LINLANG_SERIES_ITEMS.filter(x=>x.series===series-1&&hasReceipt(receipts,x.id)).length;
  return {required,collected,unlocked:collected>=required};
}
export function linlangCanPurchase(id:string,receipts:unknown):boolean{
  const item=byId.get(id);
  return !!item&&(item.grandfathered||linlangSeriesProgress(item.series,receipts).unlocked);
}
// Gross price, exactly as the verified prior accumulation formula (integer
// hundredths with final half-up rounding). Reward/currency settlement is separate.
const PRICE_BANDS=[[1000,10],[2000,9],[5000,8],[10000,7],[20000,6],[30000,5],[40000,4],[60000,3],[80000,2]] as const;
export function linlangCollectionPoints(grossCoins:number):number{
  if(!Number.isSafeInteger(grossCoins)||grossCoins<0||grossCoins>2147483647)throw new RangeError("INVALID_COLLECTION_PRICE");
  let score=0,lower=0;
  for(const [upper,rate] of PRICE_BANDS){
    score+=Math.max(0,Math.min(grossCoins,upper)-lower)*rate;
    lower=upper;
  }
  score+=Math.max(0,grossCoins-lower);
  return Math.floor((score+50)/100);
}
type PlacedAsset=Readonly<{id:string;catalogId:string;slot:number|null}>;
export function linlangDisplayBonus(assets:readonly PlacedAsset[]){
  // Input must be the server-verified ordinary decor inventory, never client claims.
  // Duplicate slot/instance records are ignored; duplicate catalog IDs do not stack.
  const candidates=assets.filter(x=>Number.isInteger(x.slot)&&x.slot!>=1&&x.slot!<=5);
  const slots=new Map<number,number>(),instances=new Map<string,number>();
  for(const x of candidates){
    slots.set(x.slot!, (slots.get(x.slot!)??0)+1);
    instances.set(x.id, (instances.get(x.id)??0)+1);
  }
  const seen=new Set<string>();
  let pct=0;
  for(const x of candidates){
    const item=byId.get(x.catalogId);
    if(!item||!x.id||slots.get(x.slot!)!==1||instances.get(x.id)!==1||seen.has(x.catalogId))continue;
    seen.add(x.catalogId);pct+=item.perStatPct;
  }
  return {speedPct:pct,yieldPct:pct,salePct:pct};
}
