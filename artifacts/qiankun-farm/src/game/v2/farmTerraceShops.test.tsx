// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarmTerraceHub } from "./FarmTerraceHub";
import {
  fruitShopTransport, parseFruitShopReceipt, parseFruitShopView, terraceFruitErrorText,
} from "./farmTerraceFruitShopTransport";
import { parseTreasureSnapshot, terraceTreasureErrorText, treasureTransport } from "./farmTerraceTreasureTransport";
import { FarmV2ApiError } from "./farmV2ApiClient";
import { createTerracePreviewTransport } from "./terrace664/terrace664Preview";

const at = "2026-12-16T00:00:00.000Z";
const catalog = [
  { ordinal: 1, sku: "spirit-beast-food", grade: "凡藏", label: "百味糧", zhu: 5, bodhi: 0, creation: 0, stockPeriod: "week", stockCap: 14, piece: null, periodKey: "W2026-12-14", soldInPeriod: 0, remaining: 14 },
  ...Array.from({ length: 23 }, (_, index) => ({
    ordinal: index + 2, sku: `sku-${index + 2}`, grade: "靈藏", label: `商品${index + 2}`,
    zhu: 10, bodhi: 1, creation: 0, stockPeriod: "month", stockCap: 2, piece: null,
    periodKey: "2026-12", soldInPeriod: 0, remaining: 2,
  })),
];
const view = { balance: { zhuguo: 100, putiguo: 50, zaohuaguo: 5 }, catalog };
// Mirrors farm_v2_terrace_fruit_shop_order: cost is charged per fruit key, the
// balance is returned with the wallet keys.
const receipt = {
  status: "ordered", sku: "spirit-beast-food", label: "百味糧", grade: "凡藏", quantity: 2,
  periodKey: "W2026-12-14", cost: { zhu: 10, bodhi: 0, creation: 0 },
  balance: { zhuguo: 90, putiguo: 50, zaohuaguo: 5 }, piece: null, requestId: "22222222-2222-4222-8222-222222222222",
};
const snapshot = { status: "ok" as const, slots: ["01", null, null] as (string | null)[], owned: ["01", "02"], pieces: ["01", "02", "03", "04", "05", "06"] };

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("仙果寶閣 transport", () => {
  it("accepts the approved 24-row view and rejects a short one", () => {
    expect(parseFruitShopView(view).catalog).toHaveLength(24);
    expect(() => parseFruitShopView({ ...view, catalog: catalog.slice(0, 23) })).toThrow("FARM_FRUIT_RESPONSE_INVALID");
    expect(parseFruitShopReceipt(receipt).balance.zhuguo).toBe(90);
    expect(parseFruitShopReceipt(receipt).cost).toEqual({ zhu: 10, bodhi: 0, creation: 0 });
    expect(() => parseFruitShopReceipt({ ...receipt, status: "ok" })).toThrow("FARM_FRUIT_RECEIPT_INVALID");
    expect(() => parseFruitShopReceipt({ ...receipt, cost: { zhuguo: 10, putiguo: 0, zaohuaguo: 0 } }))
      .toThrow("FARM_FRUIT_RECEIPT_INVALID");
  });

  it("sends the request id and maps server codes to readable text", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(view)
      .mockResolvedValueOnce(receipt);
    const transport = fruitShopTransport(request, () => "22222222-2222-4222-8222-222222222222");
    await transport.read();
    await transport.order("spirit-beast-food", 2);
    expect(request).toHaveBeenNthCalledWith(1, "farm/v2/terrace/fruit-shop", "GET");
    expect(request).toHaveBeenNthCalledWith(2, "farm/v2/terrace/fruit-shop", "POST",
      { sku: "spirit-beast-food", quantity: 2, requestId: "22222222-2222-4222-8222-222222222222" },
      "22222222-2222-4222-8222-222222222222");
    expect(terraceFruitErrorText("FARM_FRUIT_STOCK_EXHAUSTED")).toBe("本期庫存已售完");
    expect(terraceFruitErrorText("SOMETHING_ELSE")).toBe("兌換失敗，請稍後再試");
  });
});

describe("仙緣珍藏 transport", () => {
  it("parses three slots and rejects four", () => {
    expect(parseTreasureSnapshot(snapshot).slots).toEqual(["01", null, null]);
    expect(() => parseTreasureSnapshot({ ...snapshot, slots: ["01", null, null, "02"] })).toThrow("FARM_TREASURE_RESPONSE_INVALID");
  });

  it("posts slot and piece with a request id and maps refusals", async () => {
    const request = vi.fn().mockResolvedValue(snapshot);
    const transport = treasureTransport(request, () => "33333333-3333-4333-8333-333333333333");
    await transport.edit(2, "02");
    expect(request).toHaveBeenCalledWith("farm/v2/terrace/treasure-display", "POST",
      { slot: 2, piece: "02", requestId: "33333333-3333-4333-8333-333333333333" },
      "33333333-3333-4333-8333-333333333333");
    expect(terraceTreasureErrorText("FARM_TREASURE_PIECE_IN_USE")).toBe("此陳設物已擺在另一個位置");
  });
});

describe("terrace hub in a browser", () => {
  const chests = { transport: { read: async () => ({ status: "ok", sealed: { F: 1, L: 0, X: 0 } }), open: async () => ({}) } };

  it("offers only the tabs the server allows", async () => {
    const { unmount } = render(<FarmTerraceHub assetBase="/" chests={chests} />);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(await screen.findByText(/凡藏天工寶箱/)).toBeTruthy();
    unmount();
    render(<FarmTerraceHub assetBase="/" chests={chests} fruitShop={fruitShopTransport(async () => view, () => "x")} />);
    expect(screen.getByRole("tab", { name: "仙果寶閣" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "仙緣珍藏" })).toBeNull();
  });

  it("redeems on a desktop viewport and shows the new balance", async () => {
    const order = vi.fn().mockResolvedValue(receipt);
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order }} />);
    expect(await screen.findByText("本期剩餘 14")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("百味糧 數量"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "兌換 百味糧" }));
    expect(await screen.findByText("已兌換 百味糧 ×2（朱果 10）")).toBeTruthy();
    expect(order).toHaveBeenCalledWith("spirit-beast-food", 2, undefined);
    expect(screen.getAllByRole("definition").length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText("本期剩餘 12")).toBeTruthy());
  });

  it("requires each planter choice explicitly and preserves position on mobile", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const entry = { ...catalog[14]!, sku: "select-heaven-planter", label: "自選天級盆栽",
      choiceSpecies: [1, 2, 3, 4, 5, 6] };
    const read = { ...view, catalog: catalog.map((item, index) => index === 14 ? entry : item) };
    const chosen = { ...receipt, sku: entry.sku, label: entry.label, periodKey: entry.periodKey, remaining: 0,
      selectedSpecies: [2, 6], delivery: { pots: [{ species: 2, grade: "天" }, { species: 6, grade: "天" }] } };
    const request = vi.fn().mockImplementation(async (_path: string, method: string) => method === "GET" ? read : chosen);
    render(<FarmTerraceHub assetBase="/" fruitShop={fruitShopTransport(request, () => receipt.requestId)} />);
    const button = await screen.findByRole("button", { name: "兌換 自選天級盆栽" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("自選天級盆栽 數量"), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox", { name: "第 2 盆品種" }), { target: { value: "6" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "第 1 盆品種" }), { target: { value: "2" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByText(/已兌換 月海曇、混沌晶華/)).toBeTruthy();
    expect(request).toHaveBeenLastCalledWith("farm/v2/terrace/fruit-shop", "POST",
      { sku: entry.sku, quantity: 2, requestId: receipt.requestId, selectedSpecies: [2, 6] }, receipt.requestId);
    expect(button.disabled).toBe(true);
  });

  it("shows the server refusal text instead of a false success", async () => {
    const order = vi.fn().mockRejectedValue(new FarmV2ApiError(409, "FARM_FRUIT_STOCK_EXHAUSTED"));
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order }} />);
    fireEvent.click(await screen.findByRole("button", { name: "兌換 百味糧" }));
    expect((await screen.findByRole("alert")).textContent).toBe("本期庫存已售完");
  });

  it("places and removes a treasure piece on a phone viewport", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const edit = vi.fn()
      .mockResolvedValueOnce({ ...snapshot, slots: ["01", "02", null] })
      .mockResolvedValueOnce({ ...snapshot, slots: [null, "02", null] });
    render(<FarmTerraceHub assetBase="/" treasure={{ read: async () => snapshot, edit }} />);
    expect(await screen.findByText("第 1 位")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "九龍御鼎（御藏） 放入第 2 位" }));
    expect(await screen.findByText("已將 九龍御鼎（御藏） 擺入第 2 位")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤除第 1 位" }));
    expect(await screen.findByText("已撤除第 1 位陳設")).toBeTruthy();
    expect(edit).toHaveBeenNthCalledWith(1, 2, "02", undefined);
    expect(edit).toHaveBeenNthCalledWith(2, 1, null, undefined);
  });

  it("replays an order the server may already have committed", async () => {
    const order = vi.fn().mockResolvedValue({ ...receipt, quantity: 1, cost: { zhu: 5, bodhi: 0, creation: 0 } });
    const pending = [{ sku: "spirit-beast-food", quantity: 1, requestId: "44444444-4444-4444-8444-444444444444" }];
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order, pending: () => pending }} />);
    expect(await screen.findByText(/上一筆兌換未取得確認/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "兌換 百味糧" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "重試原兌換" }));
    await waitFor(() => expect(order).toHaveBeenCalledWith("spirit-beast-food", 1, "44444444-4444-4444-8444-444444444444"));
    await waitFor(() => expect(screen.queryByText(/上一筆兌換未取得確認/)).toBeNull());
  });

  it("says a purchased piece goes straight into 仙緣珍藏", async () => {
    const order = vi.fn().mockResolvedValue({ ...receipt, sku: "amethyst-tree", label: "紫晶寶樹", grade: "仙藏", piece: "01" });
    const transport = { read: async () => view, order };
    render(<FarmTerraceHub assetBase="/" fruitShop={transport} />);
    fireEvent.click(await screen.findByRole("button", { name: "兌換 百味糧" }));
    expect((await screen.findByRole("status")).textContent).toContain("已兌換 紫晶寶樹，已收入仙緣珍藏");
  });

  it("names the refusal codes for an owned or oversized piece", () => {
    expect(terraceFruitErrorText("FARM_FRUIT_PIECE_OWNED")).toBe("已擁有此珍藏，不需重複兌換");
    expect(terraceFruitErrorText("FARM_FRUIT_PIECE_QUANTITY")).toBe("珍藏每次只能兌換一件");
  });

  it("holds an order whose id is unknown instead of resending it", async () => {
    const unconfirmed = vi.fn().mockRejectedValue(new TypeError("network down"));
    const first = render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order: unconfirmed }} />);
    fireEvent.click(await screen.findByRole("button", { name: "兌換 百味糧" }));
    expect(await screen.findByText(/兌換結果未確認/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重試原兌換" })).toBeNull();
    expect((screen.getByRole("button", { name: "兌換 百味糧" }) as HTMLButtonElement).disabled).toBe(true);
    first.unmount();
    const refused = vi.fn().mockRejectedValue(new FarmV2ApiError(409, "FARM_FRUIT_BALANCE_INSUFFICIENT"));
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order: refused }} />);
    fireEvent.click(await screen.findByRole("button", { name: "兌換 百味糧" }));
    expect((await screen.findByRole("alert")).textContent).toBe("仙果不足，無法兌換");
    expect(screen.queryByText(/上一筆兌換未取得確認/)).toBeNull();
    expect((screen.getByRole("button", { name: "兌換 百味糧" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("replays an unconfirmed fruit order with the journalled id", async () => {
    const order = vi.fn().mockResolvedValueOnce({ ...receipt, requestId: "66666666-6666-4666-8666-666666666666" });
    const pending = [{ sku: "sku-1", quantity: 2, requestId: "66666666-6666-4666-8666-666666666666" }];
    // The real client hands out one transport instance, so the panel must not
    // re-read the journal on every render.
    const transport = { read: async () => view, order, pending: () => pending };
    render(<FarmTerraceHub assetBase="/" fruitShop={transport} />);
    // The journalled order blocks new purchases until it is replayed.
    expect(await screen.findByText(/上一筆兌換未取得確認/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "兌換 百味糧" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "重試原兌換" }));
    await waitFor(() => expect(order).toHaveBeenCalledWith("sku-1", 2, "66666666-6666-4666-8666-666666666666"));
    await waitFor(() => expect(screen.queryByText(/上一筆兌換未取得確認/)).toBeNull());
  });

  it("replays an unconfirmed treasure edit with the journalled id", async () => {
    const edit = vi.fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce({ ...snapshot, slots: [null, "02", null] });
    const pending = [{ slot: 2, piece: "02", requestId: "55555555-5555-4555-8555-555555555555" }];
    render(<FarmTerraceHub assetBase="/" treasure={{ read: async () => snapshot, edit, pending: () => pending }} />);
    fireEvent.click(await screen.findByRole("button", { name: "九龍御鼎（御藏） 放入第 2 位" }));
    expect(await screen.findByText(/上一筆陳設未取得確認/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重試原陳設" }));
    await waitFor(() => expect(edit).toHaveBeenLastCalledWith(2, "02", "55555555-5555-4555-8555-555555555555"));
  });

  it("renders the phone layout marker", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order: vi.fn() }} />);
    const panel = await screen.findByLabelText("仙果寶閣");
    expect(panel.getAttribute("data-layout")).toBe("mobile");
  });
});

describe("terrace 664 grid tab", () => {
  const chests = { transport: { read: async () => ({ status: "ok", sealed: { F: 1, L: 0, X: 0 } }), open: async () => ({}) } };

  it("stays hidden until the server reports the capability", () => {
    render(<FarmTerraceHub assetBase="/" chests={chests} />);
    expect(screen.queryByRole("tab", { name: "仙緣梯田" })).toBeNull();
  });

  it("opens the 664 map when the transport is bound", async () => {
    render(<FarmTerraceHub assetBase="/" chests={chests} grid664={createTerracePreviewTransport({ seed: 5 })} />);
    fireEvent.click(screen.getByRole("tab", { name: "仙緣梯田" }));
    expect(await screen.findByText(/1 \/ 12 層/)).toBeTruthy();
  });
});
