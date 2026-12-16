import { linlangArtwork,linlangOwnedEntry } from "./linlangCatalog";
import { farmV2LimitedDecorArt, limitedDecorInventoryItem, ownedLimitedDecor } from "./farmV2LimitedDecorArt";
import type { WorkshopCommand, WorkshopWarehouse } from "./workshopRuntime";
import type { InventorySlot } from "./warehousePanelInventory";

type Choice = { item: InventorySlot; command: Extract<WorkshopCommand, { kind: "placeDecor" | "selectLimitedDecor" }> };
function catalogFor(w:WorkshopWarehouse,catalogId:string,enabled:boolean) {
  return linlangOwnedEntry(w,catalogId,enabled);
}
function selectedLimitedDecor(w: WorkshopWarehouse) {
  return ownedLimitedDecor(w).find(item => item.id === w.workshop?.limitedDecorDisplayId);
}

export function caveDecorArtwork(w: WorkshopWarehouse, slot: number, assetBase = "/", fullCatalogueEnabled=false) {
  if (Number.isInteger(slot) && slot>=1 && slot<=5) {
    const placed=w.workshop?.decor.filter(d=>d.slot===slot);
    return placed?.length===1 && catalogFor(w,placed[0]!.catalogId,fullCatalogueEnabled) ? linlangArtwork(placed[0]!.catalogId,assetBase) : undefined;
  }
  const award = slot === 6 ? selectedLimitedDecor(w) : undefined;
  const art=award ? farmV2LimitedDecorArt(award,assetBase) : undefined;
  return art ? {path:art.path,grade:art.grade,
    ...("embeddedLabel" in art && art.embeddedLabel===true ? {embeddedLabel:true as const} : {})} : undefined;
}

export function caveDecorLabel(w: WorkshopWarehouse, slot: number,fullCatalogueEnabled=false): string | undefined {
  if (slot === 6) {
    const selected = selectedLimitedDecor(w);
    if (selected) return farmV2LimitedDecorArt(selected)?.name ?? selected.name;
  }
  const current = w.workshop?.decor.find(d => d.slot === slot);
  return current ? catalogFor(w,current.catalogId,fullCatalogueEnabled)?.name ?? "已擺放陳設" : undefined;
}

/** Approved origin of a slot's furnishing, read from the catalogue that owns it. */
export function caveDecorAcquisition(w: WorkshopWarehouse, slot: number, fullCatalogueEnabled = false): string | undefined {
  if (!Number.isInteger(slot) || slot < 1 || slot > 6) return undefined;
  if (slot === 6) {
    const selected = selectedLimitedDecor(w);
    const art = selected ? farmV2LimitedDecorArt(selected) : undefined;
    if (art?.sourceLabel) return art.sourceLabel;
    return "限定陳設位，僅能放置已獲得的限定陳設品（登峰成就或季榜獎勵）。";
  }
  const current = w.workshop?.decor.find(d => d.slot === slot);
  if (current && !catalogFor(w, current.catalogId, fullCatalogueEnabled)) return undefined;
  return current ? "琳琅閣陳設，可於琳琅閣更換。" : "琳琅閣陳設，可從已持有的陳設品中選取。";
}

export function caveDecorSlotName(slot: number): string {
  return slot === 6 ? "限定陳設位" : `陳設位 ${slot}`;
}

export function caveDecorChoices(w: WorkshopWarehouse, slot: number, assetBase = "/", fullCatalogueEnabled=false): Choice[] {
  const state = w.workshop;
  if (!state || !Number.isInteger(slot) || slot < 1 || slot > 6) return [];
  if (slot === 6) {
    return ownedLimitedDecor(w).filter(d => d.id !== state.limitedDecorDisplayId).map(d => ({
      item: limitedDecorInventoryItem(d,assetBase),
      command: { kind: "selectLimitedDecor", decorId: d.id },
    }));
  }
  const current = state.decor.find(d => d.slot === slot);
  const knownOccupant = !current || Boolean(catalogFor(w,current.catalogId,fullCatalogueEnabled));
  return state.decor.flatMap((asset): Choice[] => {
    const catalog = catalogFor(w,asset.catalogId,fullCatalogueEnabled);
    if (!catalog || asset.slot === slot ||
        (!knownOccupant && asset.slot !== null && asset.slot !== 6)) return [];
    const art = linlangArtwork(catalog.id,assetBase);
    return [{
      item: { id: "decor-" + asset.id, name: catalog.name, quantity: 1, category: "洞府",
        symbol: "❖", description: asset.slot === null ? "已持有・寶囊" : `已在${caveDecorSlotName(asset.slot)}`,
        ...(art?{icon:art.path}:{}),
        detail: { use: `放至${caveDecorSlotName(slot)}。`, ...(art?{image:art.path,embeddedLabel:true}:{}) } },
      command: { kind: "placeDecor", decorId: asset.id, slot },
    }];
  });
}
