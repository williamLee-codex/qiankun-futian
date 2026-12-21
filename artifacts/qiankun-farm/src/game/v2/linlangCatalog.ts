import { RELEASED_DECOR } from "./decorCatalog";
import type { WorkshopWarehouse } from "./workshopRuntime";

type LinlangEntry = Readonly<{id:string; name:string; status:"existing"|"pending"}>;
const pending = [
  "星軌天儀","蓮華玉池","紫藤花架","琉璃蓮燈","天機星儀","玉露仙醴",
  "瑤光晶簇","萬寶靈匣","天象儀台","靈木寶樹","璇璣天盤","天書卷軸",
  // Names verified from the approved original PNG nameplates, not V3 commerce.
  "青玉鶴燈","玄冰靈晶","紫霄劍碑","九宮星盤","太陰月桂","雲瀑石壁",
  "天河浮橋","星河靈泉","九霄仙樹","紫霄凌雲臺","乾坤玉燈","日月雙儀盤",
  "五彩祥雲石","玄天劍陣","九天流霞瀑","太極玄水境","萬象星河圖","乾坤山水境",
  "九霄天門","諸天仙境",
] as const;

// This index has no transaction terms. Do not derive pending V2 entries from
// the historical V3 catalog: those overlapping identifiers are not approvals.
export const LINLANG_CATALOG: readonly LinlangEntry[] = [
  ...RELEASED_DECOR.map(({id,name})=>({id,name,status:"existing" as const})),
  ...pending.map((name,i)=>({id:`DF0${19+i}`,name,status:"pending" as const})),
];
export const LINLANG_TOTAL=LINLANG_CATALOG.length;
const byId=new Map(LINLANG_CATALOG.map(entry=>[entry.id,entry]));
export function linlangArtwork(id:string,base="/") {
  const entry=byId.get(id);
  if (!entry) return undefined;
  const prefix=base.replace(/\/$/,"");
  // Every approved original uses its own product nameplate. The gallery
  // index is independent of historical commerce IDs and purchase terms.
  return {path:`${prefix}/images/farm/decor/${id}.png`,embeddedLabel:true as const};
}
export function ownedLinlangArtwork(id:string,base="/") {
  return byId.get(id)?.status==="existing" ? linlangArtwork(id,base) : undefined;
}
// Pending IDs must never be interpreted as V2 assets merely by matching an
// old identifier. The caller needs accepted commerce capability and a receipt.
export function linlangOwnedEntry(w:WorkshopWarehouse,id:string,fullCatalogueEnabled=false){
  const entry=byId.get(id);
  if(!entry)return undefined;
  if(entry.status==="existing")return entry;
  return fullCatalogueEnabled&&linlangDiscovery(w,true)?.includes(id)?entry:undefined;
}

export function linlangDiscovery(w: WorkshopWarehouse, fullCatalogueEnabled=false): readonly string[] | null {
  const receipts=w.workshop?.decorGallery;
  if(!receipts || typeof receipts!=="object" || Array.isArray(receipts))return null;
  // A gallery receipt confirms an already recorded discovery. Never count
  // quantities, unapproved future keys, limited awards, or a V3 catalog entry.
  return (fullCatalogueEnabled ? LINLANG_CATALOG : RELEASED_DECOR).filter(entry=>{
    const at=receipts[entry.id];
    return Object.hasOwn(receipts,entry.id)&&typeof at==="number"&&Number.isSafeInteger(at)&&at>0;
  }).map(({id})=>id);
}
