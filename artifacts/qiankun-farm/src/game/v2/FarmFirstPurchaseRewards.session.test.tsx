// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FarmFirstPurchaseRewards } from "./FarmFirstPurchaseRewards";

const { readFirstPurchase } = vi.hoisted(() => ({ readFirstPurchase: vi.fn() }));
vi.mock("./farmV2ApiClient", () => ({
  createFarmV2Api: () => ({ readFirstPurchase }),
}));
beforeEach(() => {
  readFirstPurchase.mockReset();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("directs an expired session to the normal farm entry and blocks checkout", async () => {
  readFirstPurchase.mockRejectedValue({ status: 401 });
  render(<FarmFirstPurchaseRewards apiBaseUrl="/api/farm-backend/" launchToken="browser-session" />);
  const alert = await screen.findByRole("alert");
  const link = within(alert).getByRole("link", { name: "重新進入福田" });
  expect(link.getAttribute("href")).toBe("/futian");
  expect(link.getAttribute("target")).toBe("_top");
  expect(screen.getByRole("button", { name: /我要儲值/ })).toHaveProperty("disabled", true);
  expect(within(alert).queryByRole("button", { name: "重新讀取" })).toBeNull();
});

it("enables checkout after a valid first-purchase status is loaded", async () => {
  readFirstPurchase.mockResolvedValue({ plans: [], claimedDays: [] });
  render(<FarmFirstPurchaseRewards apiBaseUrl="/api/farm-backend/" launchToken="browser-session" />);
  await vi.waitFor(() => expect(screen.getByRole("button", { name: /我要儲值/ })).toHaveProperty("disabled", false));
});
