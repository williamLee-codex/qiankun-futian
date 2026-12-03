// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FarmFirstPurchaseRewards } from "./FarmFirstPurchaseRewards";

const readFirstPurchase = vi.fn();
const api = { readFirstPurchase, claimFirstPurchase: vi.fn() };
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
  render(<FarmFirstPurchaseRewards api={api} />);
  const alert = await screen.findByRole("alert");
  const link = within(alert).getByRole("link", { name: "重新進入福田" });
  expect(link.getAttribute("href")).toBe("/futian");
  expect(link.getAttribute("target")).toBe("_top");
  expect(screen.getByRole("button", { name: /我要儲值/ })).toHaveProperty("disabled", true);
  expect(within(alert).queryByRole("button", { name: "重新讀取" })).toBeNull();
});

it("enables checkout after a valid first-purchase status is loaded", async () => {
  readFirstPurchase.mockResolvedValue({ plans: [], claimedDays: [] });
  render(<FarmFirstPurchaseRewards api={api} />);
  await vi.waitFor(() => expect(screen.getByRole("button", { name: /我要儲值/ })).toHaveProperty("disabled", false));
});

it.each(["original launch", "browser-session"])("uses the verified farm session after %s", async (mode) => {
  const { createFarmV2Api } = await import("./farmV2ApiClient");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path.endsWith("/session") && requests.length === 1 && mode === "original launch") {
      expect(init.method).toBe("POST");
      return Response.json({
        userId: "fixture-player",
        sessionToken: "fvs1.test-only",
        reauthenticateUrl: new URL("/futian", location.origin).href,
      });
    }
    if (path.endsWith("/state")) return Response.json({ player: { userId: "fixture-player" } });
    if (path.endsWith("/first-purchase")) {
      expect(init.method).toBe("GET");
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe(mode === "browser-session" ? null : "Bearer fvs1.test-only");
      return Response.json({ plans: [], claimedDays: [] });
    }
    return Response.json({ error: "FARM_SESSION_NOT_ACTIVE" }, { status: 401 });
  });

  const farmApi = createFarmV2Api({
    baseUrl: new URL("/api/farm-backend/", location.origin).href,
    launchToken: mode === "browser-session" ? mode : "test-launch-only",
  });
  await farmApi.readState();
  render(<FarmFirstPurchaseRewards api={farmApi} />);
  await vi.waitFor(() => expect(screen.getByRole("button", { name: /我要儲值/ })).toHaveProperty("disabled", false));
  expect(requests.map(path => path.split("/").at(-1))).toEqual(
    mode === "browser-session" ? ["state", "first-purchase"] : ["session", "state", "first-purchase"],
  );
});
