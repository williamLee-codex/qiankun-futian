import { farmV2PeakLimitedArt } from "./farmV2PeakLimitedArt";
import seasonal from "./farmV2SeasonLimitedArt.data.json";
import type { LimitedDecorAsset, WorkshopWarehouse } from "./workshopRuntime";
import type { InventorySlot } from "./warehousePanelInventory";

const seasonalByReceipt = new Map(
  seasonal.map(entry => [`${entry.period}:${entry.board}:${entry.rarity}`, entry]),
);
const rankMailId=/^rank-mail:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const frozenSeasonTitle=/^(\d{4}-Q[1-4])・([^・]{1,16})・季榜 第 ([1-9]|1[0-9]|20) 名・([珍仙神])品限定陳設$/u;
const defaultBase="/";

/** Display mapping of persisted, server-owned awards from 0025. This does not
 * use the current date or derive eligibility, change state, or grant any item. */
export function farmV2LimitedDecorArt(award: LimitedDecorAsset, assetBase=defaultBase) {
  if (award.source === "peak") {
    const art = farmV2PeakLimitedArt(award,assetBase);
    return art ? {...art,name:award.name,sourceLabel:"登峰成就獎勵。"} : undefined;
  }
  if (award.source !== "rank" || !rankMailId.test(award.id)) return undefined;
  const receipt=frozenSeasonTitle.exec(award.name);
  if (!receipt || receipt[0] !== award.name) return undefined;
  const [,period,board,,rarity]=receipt;
  const entry=seasonalByReceipt.get(`${period}:${board}:${rarity}`);
  if (!entry) return undefined;
  const label=entry.board === "天道總榜" ? "天道總榜（季榜）" : `${entry.board}季榜`;
  return {
    name:entry.name,grade:entry.rarity+"品",
    path:`${assetBase}images/farm/season-limited/${entry.edition}/${entry.file}`,
    sourceLabel:`${label}獎勵。`,
  };
}

export function ownedLimitedDecor(w: WorkshopWarehouse): LimitedDecorAsset[] {
  const records=w.workshop?.limitedDecor;
  if (!Array.isArray(records)) return [];
  const counts=new Map<string,number>();
  for(const item of records) if (typeof item?.id==="string") counts.set(item.id,(counts.get(item.id)??0)+1);
  return records.filter(d=>d && typeof d.id==="string" && d.id.length>0 && counts.get(d.id)===1 &&
    typeof d.name==="string" && d.name.trim().length>0 && typeof d.source==="string" && d.source.length>0 &&
    Number.isSafeInteger(d.acquiredAt));
}

export function limitedDecorInventoryItem(d: LimitedDecorAsset, assetBase=defaultBase): InventorySlot {
  const art=farmV2LimitedDecorArt(d,assetBase);
  return {
    id:"limited-"+d.id, name:art?.name??d.name, quantity:1, category:"洞府",
    symbol:"◆", description:"限定陳設品，只能放於洞府第六位。",
    ...(art ? { icon:art.path,detail:{grade:art.grade,image:art.path,source:art.sourceLabel,
      ...("embeddedLabel" in art && art.embeddedLabel===true ? {embeddedLabel:true} : {})} } : {}),
  };
}

export function earnedLimitedDecorInventory(w: WorkshopWarehouse, assetBase: string) {
  return ownedLimitedDecor(w).flatMap(item => {
    const result=limitedDecorInventoryItem(item,assetBase);
    return result.icon ? [result] : [];
  });
}
