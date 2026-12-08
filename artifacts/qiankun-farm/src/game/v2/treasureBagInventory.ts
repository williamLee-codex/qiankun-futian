import { RELEASED_DECOR } from "./decorCatalog";
import { FORMATION_NAMES } from "./formationSourcesRuntime";
import type { InventorySlot } from "./warehousePanelInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";

const formationIcons: Record<string, string> = {
  FORMATION_PREMIUM_V2: "taixu-xinghe-formation.webp",
  FORMATION_JIUXIAO_288: "jiuxiao-zaohua.png",
  FORMATION_XUANLING_188: "xuanling-juyuan.png",
};

export type FarmActiveTalismanEffects = { protectionExpiresAt: string | null; doubleLandIds: number[] };

export type FarmCharmInventory = Record<"farm_protection_1h" | "double_harvest" | "instant_harvest", number> & { usable?: boolean; activeEffects?: FarmActiveTalismanEffects };

const charmItems = [
  { id: "farm_protection_1h", name: "農田 1 小時保護符", symbol: "盾" },
  { id: "double_harvest", name: "收成雙倍符", symbol: "雙" },
  { id: "instant_harvest", name: "靈田瞬收符", symbol: "瞬" },
] as const;

export function treasureBagSlots(warehouse: WorkshopWarehouse, base: string, charms?: FarmCharmInventory | null) {
  const state = warehouse.workshop;
  const items: InventorySlot[] = [];
  if (!state) return { items, unavailable: true };

  for (const name of ["蘊靈砂", "九霄玉髓"] as const) {
    const quantity = state.materials[name];
    if (Number.isSafeInteger(quantity) && quantity > 0) {
      items.push({id:name, name, quantity, category:"靈物", icon:base + "images/farm/items/" + name + ".png", description:"用於盆栽合成。"});
    }
  }
  for (const decor of state.decor) {
    const name = RELEASED_DECOR.find(entry => entry.id === decor.catalogId)?.name ?? decor.catalogId;
    items.push({id:"decor-" + decor.id, name, quantity:1, category:"道具", symbol:"🏮", description:"可於洞府陳設管理擺放或收回。"});
  }
  for (const formation of state.formations ?? []) {
    const icon = formationIcons[formation.id];
    const visual = icon
      ? {icon: base + "images/farm/formations/" + icon}
      : {symbol: "✦"};
    items.push({id:"formation-" + formation.id, name:FORMATION_NAMES[formation.id] ?? formation.id, quantity:1, category:"靈物", ...visual, description:"可在護陣管理查看狀態及裝備。"});
  }
  const food = state.petFood;
  if (typeof food === "number" && Number.isSafeInteger(food) && food > 0) {
    items.push({id:"pet-food", name:"靈獸百味糧", quantity:food, category:"道具", icon:base + "images/farm/items/pet-food.png", description:"用於餵食靈獸。"});
  }
  for (const charm of charmItems) {
    const quantity = charms?.[charm.id];
    if (typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0) {
      items.push({...charm, quantity, category:"道具", description:charms?.usable ? "點擊可使用符咒。" : "數量來自福田道具庫存；使用功能尚未開放。"});
    }
  }
  return {items, unavailable: charms === null || state.petFood === undefined || state.formations === undefined};
}
