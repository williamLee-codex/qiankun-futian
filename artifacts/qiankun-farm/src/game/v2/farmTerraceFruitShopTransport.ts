import { FarmV2ApiError } from "./farmV2ApiClient.ts";

export type FruitShopBalance = { zhuguo: number; putiguo: number; zaohuaguo: number };
export type FruitShopRow = {
  ordinal: number; sku: string; grade: string; label: string;
  zhu: number; bodhi: number; creation: number;
  stockPeriod: string; stockCap: number; piece: string | null;
  periodKey: string; soldInPeriod: number; remaining: number;
};
export type FruitShopView = { balance: FruitShopBalance; catalog: FruitShopRow[] };
export type FruitShopReceipt = {
  status: "ordered"; sku: string; label: string; grade: string; quantity: number;
  periodKey: string; cost: FruitShopBalance; balance: FruitShopBalance;
  piece: string | null; requestId: string;
};
export type FarmFruitShopTransport = {
  read(): Promise<FruitShopView>;
  order(sku: string, quantity: number): Promise<FruitShopReceipt>;
};

function int(value: unknown, code: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(code);
  return value;
}
function balance(value: unknown, code: string): FruitShopBalance {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
  const row = value as Record<string, unknown>;
  return { zhuguo: int(row.zhuguo, code), putiguo: int(row.putiguo, code), zaohuaguo: int(row.zaohuaguo, code) };
}
function text(value: unknown, code: string): string {
  if (typeof value !== "string" || !value) throw new Error(code);
  return value;
}

export function parseFruitShopView(raw: unknown): FruitShopView {
  const code = "FARM_FRUIT_RESPONSE_INVALID";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(code);
  const value = raw as Record<string, unknown>;
  if (!Array.isArray(value.catalog) || value.catalog.length !== 24) throw new Error(code);
  const catalog = value.catalog.map(entry => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(code);
    const row = entry as Record<string, unknown>;
    return {
      ordinal: int(row.ordinal, code), sku: text(row.sku, code), grade: text(row.grade, code),
      label: text(row.label, code), zhu: int(row.zhu, code), bodhi: int(row.bodhi, code),
      creation: int(row.creation, code), stockPeriod: text(row.stockPeriod, code),
      stockCap: int(row.stockCap, code),
      piece: row.piece === null ? null : text(row.piece, code),
      periodKey: text(row.periodKey, code), soldInPeriod: int(row.soldInPeriod, code),
      remaining: int(row.remaining, code),
    };
  });
  return { balance: balance(value.balance, code), catalog };
}

export function parseFruitShopReceipt(raw: unknown): FruitShopReceipt {
  const code = "FARM_FRUIT_RECEIPT_INVALID";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(code);
  const value = raw as Record<string, unknown>;
  if (value.status !== "ordered") throw new Error(code);
  return {
    status: "ordered",
    sku: text(value.sku, code), label: text(value.label, code), grade: text(value.grade, code),
    quantity: int(value.quantity, code), periodKey: text(value.periodKey, code),
    cost: balance(value.cost, code), balance: balance(value.balance, code),
    piece: value.piece === null ? null : text(value.piece, code),
    requestId: text(value.requestId, code),
  };
}

const messages: Record<string, string> = {
  FARM_FRUIT_STOCK_EXHAUSTED: "本期庫存已售完",
  FARM_FRUIT_BALANCE_INSUFFICIENT: "仙果不足，無法兌換",
  FARM_FRUIT_SKU_UNKNOWN: "查無此商品",
  FARM_FRUIT_QUANTITY: "數量不正確",
  FARM_FRUIT_LEDGER_DRIFT: "帳目異常，請重新整理",
  FARM_FRUIT_AMOUNT_OVERFLOW: "金額超出上限",
  FARM_FRUIT_UNAVAILABLE: "仙果寶閣暫時無法使用",
  TERRACE_FRUIT_CLOSED: "仙果寶閣尚未開放",
  TERRACE_FRUIT_FARM_IDENTITY_REQUIRED: "請先由農場入口登入",
};
export function terraceFruitErrorText(code: string): string {
  return messages[code] ?? "兌換失敗，請稍後再試";
}

export function fruitShopTransport(
  request: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>,
  newRequestId: () => string,
): FarmFruitShopTransport {
  return {
    read: async () => parseFruitShopView(await request("farm/v2/terrace/fruit-shop", "GET")),
    order: async (sku, quantity) => {
      const requestId = newRequestId();
      const raw = await request("farm/v2/terrace/fruit-shop", "POST", { sku, quantity, requestId });
      return parseFruitShopReceipt(raw);
    },
  };
}

export function terraceErrorCode(error: unknown): string {
  if (error instanceof FarmV2ApiError) return error.code;
  return error instanceof Error ? error.message : "";
}
