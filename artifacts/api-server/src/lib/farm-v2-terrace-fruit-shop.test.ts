import { describe, expect, it } from "vitest";
import { fruitShopBalanceAt, fruitShopView, fruitStockPeriodKey, planFruitShopOrder } from "./farm-v2-terrace-fruit-shop";

const day = 86400000;
const at = Date.UTC(2026, 11, 16, 12);

describe("仙果寶閣 ledger", () => {
  it("nets cleared grants against successful orders only up to the receipt instant", () => {
    const grants = [
      { zhu: 100, bodhi: 50, creation: 10, clearedAt: at - 3 * day },
      { zhu: 40, bodhi: 20, creation: 0, clearedAt: at + day },
    ];
    const orders = [
      { sku: "spirit-beast-food", quantity: 2, zhu: 10, bodhi: 0, creation: 0, orderedAt: at - day },
      { sku: "dao-wheel", quantity: 1, zhu: 4750, bodhi: 2380, creation: 790, orderedAt: at + day },
    ];
    expect(fruitShopBalanceAt(grants, orders, at)).toEqual({ zhuguo: 90, putiguo: 50, zaohuaguo: 10 });
  });

  it("refuses a ledger that would go negative", () => {
    expect(() => fruitShopBalanceAt([], [
      { sku: "spirit-beast-food", quantity: 1, zhu: 5, bodhi: 0, creation: 0, orderedAt: at },
    ], at)).toThrow("FARM_FRUIT_LEDGER_DRIFT");
  });
});

describe("仙果寶閣 order plan", () => {
  const rich = { zhuguo: 100000, putiguo: 50000, zaohuaguo: 20000 };

  it("charges the approved price multiplied by the quantity", () => {
    const plan = planFruitShopOrder({ balance: rich, order: { sku: "double-harvest-talisman", quantity: 3 }, soldInPeriod: 0, at });
    expect(plan.cost).toEqual({ zhu: 75, bodhi: 15, creation: 0 });
    expect(plan.periodKey).toBe(fruitStockPeriodKey("week", at));
  });

  it("enforces the weekly cap and the lifetime piece cap", () => {
    expect(() => planFruitShopOrder({ balance: rich, order: { sku: "double-harvest-talisman", quantity: 1 }, soldInPeriod: 3, at }))
      .toThrow("FARM_FRUIT_STOCK_EXHAUSTED");
    expect(() => planFruitShopOrder({ balance: rich, order: { sku: "dao-wheel", quantity: 1 }, soldInPeriod: 1, at }))
      .toThrow("FARM_FRUIT_STOCK_EXHAUSTED");
    expect(planFruitShopOrder({ balance: rich, order: { sku: "dao-wheel", quantity: 1 }, soldInPeriod: 0, at }).piece).toBe("06");
  });

  it("keeps a lifetime piece to a single unit", () => {
    expect(() => planFruitShopOrder({ balance: rich, order: { sku: "dao-wheel", quantity: 2 }, soldInPeriod: 0, at }))
      .toThrow("FARM_FRUIT_PIECE_QUANTITY");
    expect(planFruitShopOrder({ balance: rich, order: { sku: "spirit-beast-food", quantity: 2 }, soldInPeriod: 0, at }).piece).toBeNull();
  });

  it("refuses an unknown sku, a zero quantity and a short balance", () => {
    expect(() => planFruitShopOrder({ balance: rich, order: { sku: "free-lunch", quantity: 1 }, soldInPeriod: 0, at })).toThrow("FARM_FRUIT_SKU_UNKNOWN");
    expect(() => planFruitShopOrder({ balance: rich, order: { sku: "spirit-beast-food", quantity: 0 }, soldInPeriod: 0, at })).toThrow("FARM_FRUIT_QUANTITY");
    expect(() => planFruitShopOrder({ balance: { zhuguo: 4, putiguo: 0, zaohuaguo: 0 }, order: { sku: "spirit-beast-food", quantity: 1 }, soldInPeriod: 0, at }))
      .toThrow("FARM_FRUIT_BALANCE_INSUFFICIENT");
  });
});

describe("仙果寶閣 view", () => {
  it("reports remaining stock per approved row", () => {
    const view = fruitShopView({ balance: { zhuguo: 1, putiguo: 2, zaohuaguo: 3 }, soldBySku: { "dao-wheel": 1 }, at });
    expect(view.catalog).toHaveLength(24);
    expect(view.catalog.find(x => x.sku === "dao-wheel")).toMatchObject({ soldInPeriod: 1, remaining: 0 });
    expect(view.catalog.find(x => x.sku === "spirit-beast-food")).toMatchObject({ soldInPeriod: 0, remaining: 14 });
    expect(view.balance).toEqual({ zhuguo: 1, putiguo: 2, zaohuaguo: 3 });
  });
});
