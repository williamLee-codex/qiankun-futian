// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarmTerraceHub } from "./FarmTerraceHub";
import {
  fruitShopTransport, parseFruitShopReceipt, parseFruitShopView, terraceFruitErrorText,
} from "./farmTerraceFruitShopTransport";
import { parseTreasureSnapshot, terraceTreasureErrorText, treasureTransport } from "./farmTerraceTreasureTransport";
import { FarmV2ApiError } from "./farmV2ApiClient";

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
const receipt = {
  status: "ordered", sku: "spirit-beast-food", label: "百味糧", grade: "凡藏", quantity: 2,
  periodKey: "W2026-12-14", cost: { zhuguo: 10, putiguo: 0, zaohuaguo: 0 },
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
    expect(() => parseFruitShopReceipt({ ...receipt, status: "ok" })).toThrow("FARM_FRUIT_RECEIPT_INVALID");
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
      { sku: "spirit-beast-food", quantity: 2, requestId: "22222222-2222-4222-8222-222222222222" });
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
      { slot: 2, piece: "02", requestId: "33333333-3333-4333-8333-333333333333" });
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
    const read = vi.fn().mockResolvedValueOnce(view).mockResolvedValueOnce({
      balance: receipt.balance, catalog: [{ ...catalog[0]!, soldInPeriod: 2, remaining: 12 }, ...catalog.slice(1)],
    });
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read, order }} />);
    expect(await screen.findByText("本期剩餘 14")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("百味糧 數量"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "兌換 百味糧" }));
    expect(await screen.findByText("已兌換 百味糧 ×2")).toBeTruthy();
    expect(order).toHaveBeenCalledWith("spirit-beast-food", 2);
    expect(screen.getAllByRole("definition").length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText("本期剩餘 12")).toBeTruthy());
  });

  it("uses current stock when a recovered receipt was already reflected after reload", async () => {
    const current = { balance: receipt.balance, catalog: [{ ...catalog[0]!, soldInPeriod: 2, remaining: 12 }, ...catalog.slice(1)] };
    const read = vi.fn().mockResolvedValue(current);
    const order = vi.fn().mockResolvedValue(receipt);
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read, order }} />);
    await screen.findByText("本期剩餘 12");
    fireEvent.change(screen.getByLabelText("百味糧 數量"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "兌換 百味糧" }));
    await screen.findByText("已兌換 百味糧 ×2");
    expect(screen.getByText("本期剩餘 12")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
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
    fireEvent.click(screen.getByRole("button", { name: "02 放入第 2 位" }));
    expect(await screen.findByText("已將 02 擺入第 2 位")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤除第 1 位" }));
    expect(await screen.findByText("已撤除第 1 位陳設")).toBeTruthy();
    expect(edit).toHaveBeenNthCalledWith(1, 2, "02");
    expect(edit).toHaveBeenNthCalledWith(2, 1, null);
  });

  it("renders the phone layout marker", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    render(<FarmTerraceHub assetBase="/" fruitShop={{ read: async () => view, order: vi.fn() }} />);
    const panel = await screen.findByLabelText("仙果寶閣");
    expect(panel.getAttribute("data-layout")).toBe("mobile");
  });
});
