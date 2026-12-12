import { RELEASED_DECOR } from "./decorCatalog";
import type { WorkshopCommand, WorkshopWarehouse } from "./workshopRuntime";
import type { InventorySlot } from "./warehousePanelInventory";

type LimitedDecor = NonNullable<NonNullable<WorkshopWarehouse["workshop"]>["limitedDecor"]>[number];
type Choice = { item: InventorySlot; command: Extract<WorkshopCommand, { kind: "placeDecor" | "selectLimitedDecor" }> };
function catalogFor(catalogId: string) {
  return RELEASED_DECOR.find(item => item.id === catalogId);
}
function limitedDecor(w: WorkshopWarehouse): LimitedDecor[] {
  const records = w.workshop?.limitedDecor;
  if (!Array.isArray(records)) return [];
  return records.filter(d => d && typeof d.id === "string" && d.id.length > 0 &&
    typeof d.name === "string" && d.name.trim().length > 0 &&
    typeof d.source === "string" && d.source.length > 0 && Number.isSafeInteger(d.acquiredAt) &&
    records.filter(other => other?.id === d.id).length === 1);
}

export function caveDecorLabel(w: WorkshopWarehouse, slot: number): string | undefined {
  if (slot === 6) {
    const selected = limitedDecor(w).find(item => item.id === w.workshop?.limitedDecorDisplayId);
    if (selected) return selected.name;
  }
  const current = w.workshop?.decor.find(d => d.slot === slot);
  return current ? catalogFor(current.catalogId)?.name ?? "已擺放陳設" : undefined;
}

export function caveDecorSlotName(slot: number): string {
  return slot === 6 ? "限定陳設位" : `陳設位 ${slot}`;
}

export function caveDecorChoices(w: WorkshopWarehouse, slot: number): Choice[] {
  const state = w.workshop;
  if (!state || !Number.isInteger(slot) || slot < 1 || slot > 6) return [];
  if (slot === 6) {
    return limitedDecor(w).filter(d => d.id !== state.limitedDecorDisplayId).map(d => ({
      item: { id: "limited-" + d.id, name: d.name, quantity: 1, category: "洞府",
        symbol: "◆", description:"限定陳設品，只能放於洞府第六位。" },
      command: { kind: "selectLimitedDecor", decorId: d.id },
    }));
  }
  const current = state.decor.find(d => d.slot === slot);
  const currentAllowed: readonly number[] = current ? catalogFor(current.catalogId)?.allowedSlots ?? [] : [];
  return state.decor.flatMap((asset): Choice[] => {
    const catalog = catalogFor(asset.catalogId);
    const allowed: readonly number[] = catalog?.allowedSlots ?? [];
    if (!catalog || asset.slot === slot || !allowed.includes(slot) ||
        (current && asset.slot !== null && asset.slot !== 6 && !currentAllowed.includes(asset.slot))) return [];
    return [{
      item: { id: "decor-" + asset.id, name: catalog.name, quantity: 1, category: "洞府",
        symbol: "❖", description: asset.slot === null ? "已持有・寶囊" : `已在${caveDecorSlotName(asset.slot)}`,
        detail: { use: `放至${caveDecorSlotName(slot)}。` } },
      command: { kind: "placeDecor", decorId: asset.id, slot },
    }];
  });
}
