import { planterUpgradeRules, type PlanterUpgradeItem } from "./planterUpgradeRules";
import { earnedLimitedDecorInventory } from "./farmV2LimitedDecorArt";
import { RELEASED_DECOR } from "./decorCatalog";
import { linlangArtwork,linlangOwnedEntry } from "./linlangCatalog";
import {LINLANG_SERIES_ITEMS} from "./linlangSeriesRules";
import { getFormationDefinition, type FormationBonusRatios } from "./formationCatalog";
import { FORMATION_NAMES } from "./formationSourcesRuntime";
import { petFoodDescription, petFoodDetail, type InventorySlot } from "./warehousePanelInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";

const formationIcons: Record<string, string> = {
  FORMATION_PREMIUM_V2: "taixu-xinghe-formation.webp",
  FORMATION_JIUXIAO_288: "jiuxiao-zaohua.png",
  FORMATION_XUANLING_188: "xuanling-juyuan.png",
};
const formationDetailImages: Record<string, string> = {
  FORMATION_PREMIUM_V2: "taixu-red-galaxy-approved.png",
  FORMATION_JIUXIAO_288: "jiuxiao-eight-gates-approved.png",
  FORMATION_XUANLING_188: "xuanling-purple-orb-approved.png",
};

export type FarmActiveTalismanEffects = { protectionExpiresAt: string | null; doubleLandIds: number[] };
export type FarmCharmInventory = Record<"farm_protection_1h" | "double_harvest" | "instant_harvest", number> & Partial<Record<PlanterUpgradeItem | "random_yellow_pot" | "random_earth_pot", number>> & { usable?: boolean; mysticUpgradeUsable?: boolean; planterUpgradeUsable?: boolean; activeEffects?: FarmActiveTalismanEffects };

const charmItems = [
  { id: "farm_protection_1h", name: "農田 1 小時保護符", file: "farm-protection-1h.webp", image: "farm-protection-1h.png",
    effect: "全六田防好友借運 1 小時；已有保護時，再加 1 小時。",
    source: "指定簽到獎勵、每週「仙緣相會」。", limit: "保護到期後自動解除。" },
  { id: "double_harvest", name: "收成雙倍符", file: "double-harvest.webp", image: "double-harvest.png",
    effect: "第一至第五田中符合條件的作物，下次收成各額外入庫一份原始產量。",
    source: "指定簽到獎勵、每週「借運求福」。", limit: "不作用於第六田；同批作物不重複套用，也不縮短生長時間。" },
  { id: "instant_harvest", name: "靈田瞬收符", file: "instant-harvest.webp",
    effect: "全六田仍生長的作物，剩 4 小時內（含）立即收成入庫；超過 4 小時縮短 4 小時。",
    source: "指定簽到獎勵、每週全部任務完成。", limit: "不影響已成熟作物或空田。" },
] as const;

function formationEffect({ growthSpeed, harvestYield, coinReward, petAssist }: FormationBonusRatios) {
  const pct = ({ numerator, denominator }: { numerator: number; denominator: number }) =>
    Math.round((numerator / denominator - 1) * 100) + "%";
  return `生長速度 +${pct(growthSpeed)}、收成量 +${pct(harvestYield)}、兌換金幣 +${pct(coinReward)}、協助效率 +${pct(petAssist)}。`;
}

const expiryFormat = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit",
});

export function treasureBagSlots(warehouse: WorkshopWarehouse, base: string, charms?: FarmCharmInventory | null,fullCatalogueEnabled=false) {
  const state = warehouse.workshop;
  const items: InventorySlot[] = [];
  if (!state) return { items, unavailable: true };
  const art = base + "images/farm/";

  items.push(...earnedLimitedDecorInventory(warehouse,base));

  for (const decor of state.decor) {
    const legacy=RELEASED_DECOR.find(entry=>entry.id===decor.catalogId);
    const entry=linlangOwnedEntry(warehouse,decor.catalogId,fullCatalogueEnabled);
    const future=entry&&LINLANG_SERIES_ITEMS.find(item=>item.id===entry.id);
    const catalog=legacy??(future?{...future,repeatable:false}:undefined);
    const portrait=entry?linlangArtwork(entry.id,base):undefined;
    items.push({
      id:"decor-" + decor.id, name:catalog?.name ?? decor.catalogId, quantity:1,
      category:"道具", symbol:"🏮", description:"用於洞府陳設，可擺放或收回。",
      ...(portrait ? {icon:portrait.path} : {}),
      detail:catalog ? {
        ...(portrait ? {image:portrait.path,embeddedLabel:true} : {}),
        use:"可放在任一已解鎖的一般陳設位（第 1～5 位）。",
        source:`洞府陳設商店，${catalog.price.toLocaleString("zh-TW")} 金幣。`,
        limit:catalog.repeatable ? undefined : "不可重複購買。",
      } : { use:"在洞府陳設管理操作。" },
    });
  }

  for (const formation of state.formations ?? []) {
    const icon = formationIcons[formation.id];
    const image = formationDetailImages[formation.id];
    const definition = getFormationDefinition(formation.id);
    const expiry = formation.expiresAt === null ? "永久持有。" : Number.isFinite(formation.expiresAt)
      ? `有效至 ${expiryFormat.format(formation.expiresAt)}（台灣時間）。` : undefined;
    const source = definition ? `護陣管理購買，原價 ${definition.priceCrystals} 水晶。`
      : formation.id === "FORMATION_ATTEND" ? "上月出勤達當月天數的 90%。"
      : formation.id.startsWith("FORMATION_FESTIVAL_") ? "對應節慶兌換碼。"
      : formation.id.startsWith("PROP_FORM_RPG_") ? "對應 RPG 成就。"
      : formation.id.startsWith("PROP_FORM_EVENT_") ? "對應活動成就。" : undefined;

    items.push({
      id:"formation-" + formation.id, name:FORMATION_NAMES[formation.id] ?? formation.id, quantity:1,
      category:"道具", ...(icon ? {icon:art + "formations/" + icon} : {symbol:"✦"}),
      description:definition ? formationEffect(definition.bonusRatios) : "於護陣管理查看及裝備。",
      detail:{image:image ? art + "formations/" + image : undefined, use:"在護陣管理啟用。", source, limit:expiry},
    });
  }
  const food = state.petFood;
  if (typeof food === "number" && Number.isSafeInteger(food) && food > 0) {
    items.push({id:"pet-food", name:"靈獸百味糧", quantity:food, category:"道具", icon:art + "items/pet-food.png",
      description:petFoodDescription, detail:petFoodDetail});
  }
  for (const charm of charmItems) {
    const quantity = charms?.[charm.id];
    if (typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0) {
      items.push({
        id:charm.id, name:charm.name, icon:art + "items/" + charm.file, quantity, category:"道具",
        description:charm.effect,
        detail:{image:"image" in charm ? art + "items/" + charm.image : undefined, source:charm.source, limit:charm.limit,
          use:charms?.usable ? "點選物品並確認，成功才扣 1 張。" : "目前不可使用，持有數量保留。"},
      });
    }
  }
  const voucherCount = charms?.random_yellow_pot;
  if (typeof voucherCount === "number" && Number.isSafeInteger(voucherCount) && voucherCount > 0) {
    items.push({
      id: "random_yellow_pot", name: "隨機黃級盆栽兌換道具",
      icon: art + "items/random-yellow-pot.webp", quantity: voucherCount, category: "道具",
      description: "隨機取得六個品種之一的黃級盆栽。",
      detail: {
        use: "點選物品並確認，成功才扣除 1 張，盆栽直接入庫。",
        source: "每日活躍度 60 點 ×1；每週「靈符妙用」×2。",
      },
    });
  }
  const earthVoucherCount = charms?.random_earth_pot;
  if (typeof earthVoucherCount === "number" && Number.isSafeInteger(earthVoucherCount) && earthVoucherCount > 0) {
    const image = art + "items/random-earth-pot.png";
    items.push({
      id: "random_earth_pot", name: "隨機地級盆栽符", icon: image, quantity: earthVoucherCount, category: "道具",
      description: "隨機取得六個品種之一的地級盆栽。",
      detail: {
        image, source: "混沌晶華展示達週期，領取站內信附件取得。",
        use: "選擇道具並確認；成功才扣除 1 張，盆栽直接入庫。",
        limit: "每張兌換 1 盆，不是將已持有盆栽升階。",
      },
    });
  }
  for (const id of Object.keys(planterUpgradeRules) as PlanterUpgradeItem[]) {
    const upgrade=planterUpgradeRules[id];
    const quantity = charms?.[id];
    if (typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0) {
      const enabled=charms?.planterUpgradeUsable===true;
      items.push({
        id, name:upgrade.name, ...(upgrade.file ? {icon:art+"items/"+upgrade.file} : {symbol:"地"}), quantity, category:"道具",
        description:enabled ? `將 1 盆${upgrade.from}級盆栽升為同品種的${upgrade.to}級，展示中的盆栽留在原位。` : "尚未開放使用。已領取的數量保留。",
        detail:{
          source:upgrade.source,
          use:`在「盆栽合成」選擇${upgrade.from}級盆栽，再按使用升級符。升級成功才扣 1 張。`,
          limit:enabled ? `限六種${upgrade.from}級盆栽，不適用於其他品階。` : undefined,
        },
      });
    }
  }
  return {items, unavailable: charms === null || state.petFood === undefined || state.formations === undefined};
}
