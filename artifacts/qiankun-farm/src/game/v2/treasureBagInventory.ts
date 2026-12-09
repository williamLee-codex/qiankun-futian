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

export type FarmCharmInventory = Record<"farm_protection_1h" | "double_harvest" | "instant_harvest", number> & Partial<Record<"yellow_upgrade" | "mystic_upgrade", number>> & { usable?: boolean; mysticUpgradeUsable?: boolean; activeEffects?: FarmActiveTalismanEffects };

const charmItems = [
  { id: "farm_protection_1h", name: "農田 1 小時保護符", file: "farm-protection-1h.webp" },
  { id: "double_harvest", name: "收成雙倍符", file: "double-harvest.webp" },
  { id: "instant_harvest", name: "靈田瞬收符", file: "instant-harvest.webp" },
] as const;

export function treasureBagSlots(warehouse: WorkshopWarehouse, base: string, charms?: FarmCharmInventory | null) {
  const state = warehouse.workshop;
  const items: InventorySlot[] = [];
  if (!state) return { items, unavailable: true };

  for (const decor of state.decor) {
    const name = RELEASED_DECOR.find(entry => entry.id === decor.catalogId)?.name ?? decor.catalogId;
    items.push({id:"decor-" + decor.id, name, quantity:1, category:"道具", symbol:"🏮", description:"可於洞府陳設管理擺放或收回。"});
  }
  for (const formation of state.formations ?? []) {
    const icon = formationIcons[formation.id];
    const visual = icon
      ? {icon: base + "images/farm/formations/" + icon}
      : {symbol: "✦"};
    items.push({id:"formation-" + formation.id, name:FORMATION_NAMES[formation.id] ?? formation.id, quantity:1, category:"道具", ...visual, description:"可在護陣管理查看狀態及裝備。"});
  }
  const food = state.petFood;
  if (typeof food === "number" && Number.isSafeInteger(food) && food > 0) {
    items.push({id:"pet-food", name:"靈獸百味糧", quantity:food, category:"道具", icon:base + "images/farm/items/pet-food.png", description:"用於餵食靈獸。"});
  }
  for (const charm of charmItems) {
    const quantity = charms?.[charm.id];
    if (typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0) {
      items.push({id:charm.id, name:charm.name, icon:base + "images/farm/items/" + charm.file, quantity, category:"道具", description:charms?.usable ? "點擊可使用符咒。" : "數量來自福田道具庫存；使用功能尚未開放。"});
    }
  }
  // Unreleased upgrades keep their existing stored-item treatment.
  for (const upgrade of [
    { id: "yellow_upgrade", name: "黃級盆栽升級符", file: "yellow-upgrade.webp" },
    { id: "mystic_upgrade", name: "玄級盆栽升級符", file: "mystic-upgrade.webp" },
  ] as const) {
    const quantity = charms?.[upgrade.id];
    if (typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0) {
      items.push({id:upgrade.id, name:upgrade.name, icon:base + "images/farm/items/" + upgrade.file, quantity, category:"道具", description:upgrade.id==="mystic_upgrade" && charms?.mysticUpgradeUsable ? "可將任一品種的黃級盆栽升為同品種的玄級。" : "尚未開放使用。已領取的數量保留。"});
    }
  }
  return {items, unavailable: charms === null || state.petFood === undefined || state.formations === undefined};
}
