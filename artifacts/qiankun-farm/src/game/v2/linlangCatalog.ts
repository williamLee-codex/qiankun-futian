import { RELEASED_DECOR } from "./decorCatalog";
import type { WorkshopWarehouse } from "./workshopRuntime";

type LinlangEntry = Readonly<{id:string; name:string; status:"existing"|"pending"}>;
const pending = [
  "星軌天儀","蓮華玉池","紫藤花架","琉璃蓮燈","天機星儀","玉露仙醴",
  "瑤光晶簇","萬寶靈匣","天象儀台","靈木寶樹","璇璣天盤","天書卷軸",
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
  // The approved original PNGs match the 18 released V2 product names.
  // DF019–DF030 have different names in the production index: retain their
  // existing WebP art rather than silently reassigning those products.
  return entry.status === "existing"
    ? {path:`${prefix}/images/farm/decor/${id}.png`,embeddedLabel:false as const}
    : {path:`${prefix}/images/farm/linlang/${id}.webp`,embeddedLabel:true as const};
}
export function ownedLinlangArtwork(id:string,base="/") {
  return byId.get(id)?.status==="existing" ? linlangArtwork(id,base) : undefined;
}

export function linlangDiscovery(w: WorkshopWarehouse): readonly string[] | null {
  const receipts=w.workshop?.decorGallery;
  if(!receipts || typeof receipts!=="object" || Array.isArray(receipts))return null;
  // A gallery receipt confirms an already recorded discovery. Never count
  // quantities, unapproved future keys, limited awards, or a V3 catalog entry.
  return RELEASED_DECOR.filter(entry=>{
    const at=receipts[entry.id];
    return Object.hasOwn(receipts,entry.id)&&typeof at==="number"&&Number.isSafeInteger(at)&&at>0;
  }).map(({id})=>id);
}
