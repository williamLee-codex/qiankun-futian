// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createFarmV2Api } from "./farmV2ApiClient";

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom keeps sessionStorage for the whole file; each case starts empty.
  sessionStorage.clear();
});

const signIn = () => Response.json({
  userId: "account-1", sessionToken: "fvs1.test",
  reauthenticateUrl: "https://farm.example/api/apps/qiankun-futian/launch",
});
const view = {
  balance: { zhuguo: 100, putiguo: 50, zaohuaguo: 5 },
  catalog: Array.from({ length: 24 }, (_, index) => ({
    ordinal: index + 1, sku: `sku-${index + 1}`, grade: "凡藏", label: `商品${index + 1}`,
    zhu: 1, bodhi: 0, creation: 0, stockPeriod: "week", stockCap: 5, piece: null,
    periodKey: "W2026-12-14", soldInPeriod: 0, remaining: 5,
  })),
};
const snapshot = { status: "ok", slots: [null, null, null], owned: ["01"], pieces: ["01", "02", "03", "04", "05", "06"] };

it("keeps one id for a fruit order across the automatic retry and the journal", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2)).rejects.toThrow("network down");

  const posts = fetcher.mock.calls.slice(2);
  expect(posts).toHaveLength(2);
  const bodies = posts.map(call => JSON.parse(call[1].body as string) as { requestId: string });
  expect(bodies[0].requestId).toBe(bodies[1].requestId);
  expect(posts[0][1].headers["x-request-id"]).toBe(bodies[0].requestId);
  expect(posts[1][1].headers["x-request-id"]).toBe(bodies[0].requestId);
  expect(api.terraceFruitShopTransport.pending!()).toEqual([
    { sku: "sku-1", quantity: 2, requestId: bodies[0].requestId },
  ]);
});

it("replays a pending fruit order with the same id and clears it on the receipt", async () => {
  const receipt = {
    status: "ordered", sku: "sku-1", label: "商品1", grade: "凡藏", quantity: 2,
    periodKey: "W2026-12-14", cost: { zhu: 2, bodhi: 0, creation: 0 },
    balance: { zhuguo: 98, putiguo: 50, zaohuaguo: 5 }, piece: null,
    requestId: "00000000-0000-4000-8000-0000000000aa",
  };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValueOnce(new TypeError("network down"))
    .mockRejectedValueOnce(new TypeError("network down"))
    .mockResolvedValueOnce(Response.json(receipt));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2)).rejects.toThrow("network down");
  const [pending] = api.terraceFruitShopTransport.pending!();

  await api.terraceFruitShopTransport.order(pending.sku, pending.quantity, pending.requestId);
  const last = fetcher.mock.calls.at(-1)!;
  expect(JSON.parse(last[1].body as string)).toEqual({ sku: "sku-1", quantity: 2, requestId: pending.requestId });
  expect(api.terraceFruitShopTransport.pending!()).toEqual([]);
});

it("drops the journal entry on a definite 4xx refusal", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValue(Response.json({ error: "FARM_FRUIT_STOCK_EXHAUSTED" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2)).rejects.toMatchObject({ code: "FARM_FRUIT_STOCK_EXHAUSTED" });
  expect(api.terraceFruitShopTransport.pending!()).toEqual([]);
});

it("journals a treasure edit under the id the server dedupes on", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceTreasureTransport.read();
  await expect(api.terraceTreasureTransport.edit(2, "01")).rejects.toThrow("network down");
  const [pending] = api.terraceTreasureTransport.pending!();
  expect(pending).toMatchObject({ slot: 2, piece: "01" });
  const posts = fetcher.mock.calls.slice(2);
  expect(posts.every(call => call[1].headers["x-request-id"] === pending.requestId)).toBe(true);
  expect(JSON.parse(posts[0][1].body as string)).toMatchObject({ slot: 2, piece: "01", requestId: pending.requestId });
});

it("journals a chest command so a reload can replay it", async () => {
  const command = { tier: "X", mode: "all", id: "51000000-0000-4000-8000-000000000077" } as const;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json({ status: "ok", sealed: { F: 0, L: 0, X: 3 } }))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceChestTransport.read();
  await expect(api.terraceChestTransport.open(command)).rejects.toThrow("network down");
  expect(api.terraceChestTransport.pending!()).toEqual([command]);
});

it("restores a pending order after a reload so the retry keeps the same id", async () => {
  const receipt = {
    status: "ordered", sku: "sku-1", label: "商品1", grade: "凡藏", quantity: 1,
    periodKey: "W2026-12-14", cost: { zhu: 1, bodhi: 0, creation: 0 },
    balance: { zhuguo: 99, putiguo: 50, zaohuaguo: 5 }, piece: null,
    requestId: "00000000-0000-4000-8000-0000000000bb",
  };
  const first = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", first);
  const before = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await before.terraceFruitShopTransport.read();
  await expect(before.terraceFruitShopTransport.order("sku-1", 1)).rejects.toThrow("network down");
  const [kept] = before.terraceFruitShopTransport.pending!();

  // A reload builds a new client; the journal in sessionStorage must survive it.
  const second = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValueOnce(Response.json({ ...receipt, requestId: kept.requestId }));
  vi.stubGlobal("fetch", second);
  const after = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await after.terraceFruitShopTransport.read();
  expect(after.terraceFruitShopTransport.pending!()).toEqual([kept]);
  await after.terraceFruitShopTransport.order(kept.sku, kept.quantity, kept.requestId);
  expect(JSON.parse(second.mock.calls.at(-1)![1].body as string)).toEqual(
    { sku: "sku-1", quantity: 1, requestId: kept.requestId });
  expect(after.terraceFruitShopTransport.pending!()).toEqual([]);
});
