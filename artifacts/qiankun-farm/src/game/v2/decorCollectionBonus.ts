import { DECOR_CATALOG } from "./decorCatalog";

/**
 * 琳琅藏典：只依首次收藏的不同一般陳設計算。
 * 不看陳設是否展示，也不計入登峰、功德或其他限定陳設。
 * decorGallery 由伺服器在首次購買成功時寫入，不可使用用戶端傳入值核發收益。
 */
export function decorCollectionCount(decorGallery: Readonly<Record<string, number>> | null | undefined): number {
  if (!decorGallery) return 0;
  return DECOR_CATALOG.reduce(
    (count, item) => count + (Object.prototype.hasOwnProperty.call(decorGallery, item.id) ? 1 : 0),
    0,
  );
}

export function decorCollectionBonusPercent(
  decorGallery: Readonly<Record<string, number>> | null | undefined,
): number {
  return Math.floor(decorCollectionCount(decorGallery) / 3);
}

export function decorCollectionBonuses(
  decorGallery: Readonly<Record<string, number>> | null | undefined,
) {
  const collected = decorCollectionCount(decorGallery);
  const percent = Math.floor(collected / 3);
  return {
    collected,
    total: DECOR_CATALOG.length,
    growthSpeedPercent: percent,
    harvestYieldPercent: percent,
    coinRewardPercent: percent,
  };
}

/**
 * 陳設收藏積分按每100金幣的分段邊際積分計算，只在最終四捨五入一次。
 * 領取積分應以伺服器首次收藏記錄為準，重複購買不得重複發給。
 */
export function decorCollectionScoreForPrice(price: number): number {
  if (!Number.isSafeInteger(price) || price < 0) throw new Error("INVALID_DECOR_PRICE");
  const boundaries = [1000, 2000, 5000, 10000, 20000, 30000, 40000, 60000, 80000, Number.POSITIVE_INFINITY];
  const perHundred = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  let previous = 0;
  let score = 0;
  for (let i = 0; i < boundaries.length; i++) {
    const quantity = Math.max(0, Math.min(price, boundaries[i]) - previous);
    score += (quantity * perHundred[i]) / 100;
    if (price <= boundaries[i]) break;
    previous = boundaries[i];
  }
  return Math.round(score);
}

export function decorCollectionScore(
  decorGallery: Readonly<Record<string, number>> | null | undefined,
): number {
  if (!decorGallery) return 0;
  return DECOR_CATALOG.reduce(
    (score, item) => score + (Object.prototype.hasOwnProperty.call(decorGallery, item.id)
      ? decorCollectionScoreForPrice(item.price) : 0),
    0,
  );
}
