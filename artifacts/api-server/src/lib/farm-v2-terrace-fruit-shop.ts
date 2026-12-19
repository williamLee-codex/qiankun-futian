import {
  TERRACE_FRUIT_CATALOG,
  TERRACE_TREASURE_PIECES,
  terraceFruitSku,
  type TerraceFruitSku,
} from "../../../qiankun-farm/src/game/v2/terraceFruitCatalog";

export type FruitBalance = Readonly<{ zhuguo: number; putiguo: number; zaohuaguo: number }>;
export type FruitGrant = Readonly<{ zhu: number; bodhi: number; creation: number; clearedAt: number }>;
export type FruitOrderRow = Readonly<{
  sku: string; quantity: number; zhu: number; bodhi: number; creation: number; orderedAt: number;
}>;
export type FruitOrder = Readonly<{ sku: string; quantity: number }>;

const CLOSED_BALANCE: FruitBalance = Object.freeze({ zhuguo: 0, putiguo: 0, zaohuaguo: 0 });

function amount(value: unknown, code: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(code);
  return value;
}

/** Port of the approved `fruit_shop_balance_at`: grants from cleared layers minus successful orders. */
export function fruitShopBalanceAt(grants: readonly FruitGrant[], orders: readonly FruitOrderRow[], at: number): FruitBalance {
  if (!Number.isFinite(at)) throw new Error("FARM_FRUIT_INVALID_TIME");
  const earned = { zhuguo: 0, putiguo: 0, zaohuaguo: 0 };
  for (const grant of grants) {
    if (grant.clearedAt > at) continue;
    earned.zhuguo += amount(grant.zhu, "FARM_FRUIT_GRANT_FORMAT");
    earned.putiguo += amount(grant.bodhi, "FARM_FRUIT_GRANT_FORMAT");
    earned.zaohuaguo += amount(grant.creation, "FARM_FRUIT_GRANT_FORMAT");
  }
  const spent = { zhuguo: 0, putiguo: 0, zaohuaguo: 0 };
  for (const order of orders) {
    if (order.orderedAt > at) continue;
    spent.zhuguo += amount(order.zhu, "FARM_FRUIT_ORDER_FORMAT");
    spent.putiguo += amount(order.bodhi, "FARM_FRUIT_ORDER_FORMAT");
    spent.zaohuaguo += amount(order.creation, "FARM_FRUIT_ORDER_FORMAT");
  }
  const balance = {
    zhuguo: earned.zhuguo - spent.zhuguo,
    putiguo: earned.putiguo - spent.putiguo,
    zaohuaguo: earned.zaohuaguo - spent.zaohuaguo,
  };
  for (const value of Object.values(balance)) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("FARM_FRUIT_LEDGER_DRIFT");
  }
  return balance;
}

export function fruitStockPeriodKey(period: TerraceFruitSku["stockPeriod"], at: number): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) throw new Error("FARM_FRUIT_INVALID_TIME");
  const year = date.getUTCFullYear();
  if (period === "lifetime") return "lifetime";
  if (period === "season") return `${year}-S${Math.floor(date.getUTCMonth() / 3) + 1}`;
  if (period === "month") return `${year}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const monday = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return `W${monday.toISOString().slice(0, 10)}`;
}

/**
 * Prices and stock caps come only from the approved catalogue, and the cost is
 * charged in the same transaction that records the order.
 */
export function planFruitShopOrder(input: {
  balance: FruitBalance;
  order: FruitOrder;
  soldInPeriod: number;
  at: number;
}) {
  const { order, balance } = input;
  const item = terraceFruitSku(order.sku);
  if (!item) throw new Error("FARM_FRUIT_SKU_UNKNOWN");
  const quantity = amount(order.quantity, "FARM_FRUIT_QUANTITY");
  if (quantity === 0) throw new Error("FARM_FRUIT_QUANTITY");
  if (item.piece && quantity !== 1) throw new Error("FARM_FRUIT_PIECE_QUANTITY");
  const sold = amount(input.soldInPeriod, "FARM_FRUIT_STOCK_FORMAT");
  if (sold + quantity > item.stockCap) throw new Error("FARM_FRUIT_STOCK_EXHAUSTED");
  const cost = {
    zhu: item.zhu * quantity,
    bodhi: item.bodhi * quantity,
    creation: item.creation * quantity,
  };
  if (![cost.zhu, cost.bodhi, cost.creation].every(Number.isSafeInteger)) throw new Error("FARM_FRUIT_AMOUNT_OVERFLOW");
  if (cost.zhu > balance.zhuguo || cost.bodhi > balance.putiguo || cost.creation > balance.zaohuaguo)
    throw new Error("FARM_FRUIT_BALANCE_INSUFFICIENT");
  return {
    sku: item.sku,
    label: item.label,
    grade: item.grade,
    quantity,
    cost,
    periodKey: fruitStockPeriodKey(item.stockPeriod, input.at),
    piece: item.piece,
  };
}

export function fruitShopView(input: {
  balance: FruitBalance;
  soldBySku: Readonly<Record<string, number>>;
  at: number;
}) {
  return {
    balance: input.balance,
    catalog: TERRACE_FRUIT_CATALOG.map(item => ({
      ...item,
      periodKey: fruitStockPeriodKey(item.stockPeriod, input.at),
      soldInPeriod: input.soldBySku[item.sku] ?? 0,
      remaining: Math.max(0, item.stockCap - (input.soldBySku[item.sku] ?? 0)),
    })),
  };
}

export const TERRACE_TREASURE_PIECE_SET: readonly string[] = TERRACE_TREASURE_PIECES;
export const CLOSED_FRUIT_BALANCE = CLOSED_BALANCE;
