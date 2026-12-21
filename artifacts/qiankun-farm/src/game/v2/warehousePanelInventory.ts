import { farmArtworkUrl } from "./farmArtworkAliases";
import { getExchangeRate, getSeedPack } from "./canonicalEconomyData";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { FARM_PET_FOOD } from "./petRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";

export type InventorySlotDetail = {
  grade?: string;
  image?: string;
  embeddedLabel?: true;
  use?: string;
  source?: string;
  limit?: string;
};

export type InventorySlot = {
  id: string;
  category: string;
  name: string;
  quantity: number;
  icon?: string;
  symbol?: string;
  description: string;
  detail?: InventorySlotDetail;
};

export const petFoodDescription = "用於餵食靈獸，使牠上陣守護。";
export const petFoodDetail: InventorySlotDetail = {
  use: "在靈獸面板餵食已持有的靈獸。",
  source: `靈獸面板購買，單價 ${FARM_PET_FOOD.priceCoins} 金幣。`,
  limit: "不同靈獸所需飼料數量不同。",
};

const materialSources = {
  蘊靈砂: "每日活躍獎勵、每週「靈植培育」及指定簽到獎勵。",
  九霄玉髓: "每週「仙友互助」及指定簽到獎勵。",
};

export function warehouseSlots(warehouse: WorkshopWarehouse, assetBase = "/") {
  const items: InventorySlot[] = [];
  let unavailable = false;
  function add(item: Omit<InventorySlot, "quantity">, quantity: number | undefined) {
    if (quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 0) {
      unavailable = true;
    } else if (quantity > 0) {
      items.push({ ...item, quantity });
    }
  }

  const base = assetBase + "images/";
  for (const land of FARM_V2_LANDS) {
    const pack = getSeedPack(land.id);
    const rate = getExchangeRate(land.id);
    add({
      id: "seed-" + land.id, category: "種子", name: land.seedName,
      icon: base + `farm/items/seeds/seed-${land.id}.png`,
      description: `播種後長成${land.cropName}；基礎生長時間 ${land.growthHours} 小時。`,
      detail: {
        use: `在已開通的空田「${land.landName}」播種。`,
        source: pack.purchasable ? `福田耕作購入，每份 ${pack.quantity} 顆，${pack.price} 金幣。` : "開通第六田後，經第六田領取。",
        limit: pack.purchasable ? "只能種於對應農田。" : "不可購買；僅能種於第六田。",
      },
    }, warehouse.seeds[land.id]);
    add({
      id: "crop-" + land.id, category: "作物", name: land.cropName,
      icon: base + `plants/${land.id}-0.webp`,
      description: `可用於同品種盆栽合成，或以 ${rate.cropQuantity} 株換 ${rate.rewardQuantity} ${rate.currency === "coins" ? "金幣" : "水晶"}（基礎比例）。`,
      detail: { use: "在盆栽合成或作物兌換中使用。", source: `收成${land.landName}的對應作物。` },
    }, warehouse.crops[land.id]);
  }

  for (const name of ["蘊靈砂", "九霄玉髓"] as const) {
    const grades = name === "蘊靈砂" ? "黃、玄、地" : "天、仙、神";
    add({
      id:name, category:"材料", name, icon:farmArtworkUrl(`images/farm/items/${name}.png`, assetBase),
      description: `用於${grades}級盆栽合成。`,
      detail: { use: "配方所需材料足夠後，在盆栽合成面板確認。", source: materialSources[name] },
    }, warehouse.workshop?.materials[name]);
  }
  add({id:"pet-food", category:"材料", name:FARM_PET_FOOD.id, icon:base + "farm/items/pet-food.png",
    description:petFoodDescription, detail:petFoodDetail}, warehouse.workshop?.petFood);
  return {items, unavailable};
}
