// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach as afterTest, expect, it, vi } from "vitest";
import { FarmRandomYellowPotVoucherDialog } from "./FarmRandomYellowPotVoucherDialog";
import { createFarmV2Api } from "./farmV2ApiClient";
import { treasureBagSlots } from "./treasureBagInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";

const warehouse = { workshop: { decor: [], formations: [], materials: {}, petFood: 0 } } as unknown as WorkshopWarehouse;
const balances = { farm_protection_1h: 0, double_harvest: 0, instant_harvest: 0 };
const session = { userId: "test-voucher-owner", sessionToken: "fvs1.session", reauthenticateUrl: "https://platform.test/launch" };
const reward = { id: "pot-id", species: 6, grade: "黃" };
afterTest(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

it("shows a separately named voucher, using the real reward artwork and authoritative count", () => {
  const bag = treasureBagSlots(warehouse, "/farm-v2/", { ...balances, random_yellow_pot: 2, yellow_upgrade: 1 });
  expect(bag.items.find(item => item.id === "random_yellow_pot")).toMatchObject({
    name: "隨機黃級盆栽兌換道具", category: "道具", quantity: 2,
    icon: "/farm-v2/images/farm/items/random-yellow-pot.webp",
  });
  expect(bag.items.find(item => item.id === "yellow_upgrade")?.name).toBe("黃級盆栽升級符");
  for (const quantity of [0, -1, 1.5]) {
    expect(treasureBagSlots(warehouse, "/", { ...balances, random_yellow_pot: quantity }).items).toEqual([]);
  }
});

it("sends the same UUID in the body and header on automatic and explicit retry, then a new one after settlement", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
    .mockRejectedValueOnce(new TypeError("connection lost after send"))
    .mockRejectedValueOnce(new TypeError("connection lost on retry"))
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json({ status: "already_redeemed", reward }))
    .mockResolvedValueOnce(Response.json({ status: "redeemed", reward }));
  vi.stubGlobal("fetch", fetchMock);
  const api = createFarmV2Api({baseUrl: "https://example.test/api", launchToken: "token"});
  await expect(api.redeemRandomYellowPot()).rejects.toThrow();
  const reopened = createFarmV2Api({baseUrl: "https://example.test/api", launchToken: "token"});
  await expect(reopened.redeemRandomYellowPot()).resolves.toEqual({ status: "already_redeemed", reward });
  await expect(reopened.redeemRandomYellowPot()).resolves.toEqual({ status: "redeemed", reward });
  const calls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/random-yellow-pot"));
  expect(calls.every(([url]) => url === "https://example.test/api/farm/v2/consumables/random-yellow-pot")).toBe(true);
  const ids = calls.map(([, init]) => {
    const id = JSON.parse(init.body).requestId;
    expect(new Headers(init.headers).get("x-request-id")).toBe(id);
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);
    return id;
  });
  expect(ids.slice(0, 3)).toEqual([ids[0], ids[0], ids[0]]);
  expect(ids[3]).not.toBe(ids[0]);
});

it("requires confirmation, prevents extra clicks during the request, and refreshes only confirmed results", async () => {
  let resolve!: (value: { status: "already_redeemed"; reward: typeof reward }) => void;
  const redeem = vi.fn(() => new Promise<{ status: "already_redeemed"; reward: typeof reward }>(r => { resolve = r; }));
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<FarmRandomYellowPotVoucherDialog onClose={vi.fn()} onRedeem={redeem} onRefresh={refresh} />);
  expect(redeem).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: "確認兌換 1 張" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(redeem).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  resolve({ status: "already_redeemed", reward });
  expect(await screen.findByText("已取得 1 盆黃級盆栽。")).toBeTruthy();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "確認兌換 1 張" })).toBeNull();
});

it("does not display a new pot or refresh on refusal; an uncertain request can be retried", async () => {
  const redeem = vi.fn().mockRejectedValueOnce(new TypeError("failed")).mockResolvedValueOnce({ status: "missing_item" });
  const refresh = vi.fn();
  render(<FarmRandomYellowPotVoucherDialog onClose={vi.fn()} onRedeem={redeem} onRefresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "確認兌換 1 張" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("不會重複扣除"));
  fireEvent.click(screen.getByRole("button", { name: "確認兌換 1 張" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("沒有可兌換的道具"));
  expect(screen.queryByText("已取得 1 盆黃級盆栽。")).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});

it("does not lose the pending identity when the server sends a malformed success receipt", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json({ status: "redeemed" }))
    .mockResolvedValueOnce(Response.json({ status: "already_redeemed", reward }));
  vi.stubGlobal("fetch", fetchMock);
  const api = createFarmV2Api({ baseUrl: "https://example.test/api", launchToken: "token" });
  await expect(api.redeemRandomYellowPot()).rejects.toThrow("FARM_VOUCHER_RECEIPT_INVALID");
  await expect(api.redeemRandomYellowPot()).resolves.toMatchObject({ status: "already_redeemed", reward });
  expect(new Headers(fetchMock.mock.calls[1][1].headers).get("x-request-id")).toBe(
    new Headers(fetchMock.mock.calls[2][1].headers).get("x-request-id"),
  );
});


it("shows Earth art separately without inventing Mystic or Heavenly vouchers", () => {
  const bag = treasureBagSlots(warehouse, "/farm-v2/", {...balances, random_yellow_pot: 1, random_earth_pot: 2});
  expect(bag.items.map(item=>[item.id,item.quantity])).toEqual([["random_yellow_pot",1],["random_earth_pot",2]]);
  expect(bag.items[1]).toMatchObject({name:"隨機地級盆栽符",icon:"/farm-v2/images/farm/items/random-earth-pot.png"});
});

it("Earth confirmation shows the correct grade", async () => {
  const redeem=vi.fn().mockResolvedValue({status:"redeemed",reward:{...reward,grade:"地"}});
  render(<FarmRandomYellowPotVoucherDialog grade="地" onClose={vi.fn()} onRedeem={redeem} onRefresh={vi.fn()} />);
  expect(screen.getByText(/隨機取得六個品種之一的地級盆栽/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"確認兌換 1 張"}));
  expect(await screen.findByText("已取得 1 盆地級盆栽。")).toBeTruthy();
});

it("keeps the Earth request after a wrong-grade receipt or pending recovery", async () => {
  const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json({status:"redeemed",reward}))
    .mockResolvedValueOnce(Response.json({status:"recovery_required"}))
    .mockResolvedValueOnce(Response.json({status:"already_redeemed",reward:{...reward,grade:"地"}}));
  vi.stubGlobal("fetch",fetchMock);
  const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
  await expect(api.redeemRandomEarthPot()).rejects.toThrow("FARM_VOUCHER_RECEIPT_INVALID");
  await expect(api.redeemRandomEarthPot()).resolves.toMatchObject({status:"recovery_required"});
  await expect(api.redeemRandomEarthPot()).resolves.toMatchObject({status:"already_redeemed"});
  const ids=fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/random-earth-pot")).map(([,init])=>JSON.parse(init.body).requestId);
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(1);
});
