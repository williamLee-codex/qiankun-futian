// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
  expect(screen.getByRole("link", { name: /我要儲值/ }).getAttribute("href")).toBeNull();
  expect(within(alert).queryByRole("button", { name: "重新讀取" })).toBeNull();
});

it("enables checkout after a valid first-purchase status is loaded", async () => {
  readFirstPurchase.mockResolvedValue({ plans: [], claimedDays: [] });
  render(<FarmFirstPurchaseRewards api={api} />);
  await vi.waitFor(() => expect(screen.getByRole("link", { name: /我要儲值/ }).getAttribute("href")).toBe("/top-up#package-crystal_60"));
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
  await vi.waitFor(() => expect(screen.getByRole("link", { name: /我要儲值/ }).getAttribute("href")).toBe("/top-up#package-crystal_60"));
  expect(requests.map(path => path.split("/").at(-1))).toEqual(
    mode === "browser-session" ? ["state", "first-purchase"] : ["session", "state", "first-purchase"],
  );
});

const eligibleA = () => ({
  plans: [{ plan_id: "A", paid_at: new Date(Date.now() - 60_000).toISOString(), purchased_crystals: 60, bonus_crystals_total: 60 }],
  claimedDays: [],
});

it("keeps the session recovery message if refreshing after a successful claim returns 401", async () => {
  const read = vi.fn().mockResolvedValueOnce(eligibleA()).mockRejectedValueOnce({ status: 401 });
  const claim = vi.fn().mockResolvedValue({ status: "claimed" });
  render(<FarmFirstPurchaseRewards api={{ readFirstPurchase: read, claimFirstPurchase: claim }} />);
  fireEvent.click(await screen.findByRole("button", { name: /點擊領取第1天獎勵/ }));
  const alert = await screen.findByRole("alert");
  expect(claim).toHaveBeenCalledExactlyOnceWith("A", 1);
  expect(alert.textContent).toContain("福田登入已失效");
  expect(alert.textContent).not.toContain("領取成功");
  expect(within(alert).getByRole("link", { name: "重新進入福田" }).getAttribute("href")).toBe("/futian");
  expect(screen.getByRole("link", { name: /我要儲值/ }).getAttribute("href")).toBeNull();
});

it("reports confirmed success and shows the server's claimed state after refresh", async () => {
  const initial = eligibleA();
  const read = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce({ ...initial,
    plans: [{ ...initial.plans[0], paid_at: new Date().toISOString() }],
    claimedDays: [{ plan_id: "A", claim_day: 1 }],
  });
  const claim = vi.fn().mockResolvedValue({ status: "claimed" });
  render(<FarmFirstPurchaseRewards api={{ readFirstPurchase: read, claimFirstPurchase: claim }} />);
  fireEvent.click(await screen.findByRole("button", { name: /點擊領取第1天獎勵/ }));
  expect((await screen.findByRole("status")).textContent).toBe("領取成功");
  expect(screen.getByRole("button", { name: /第1天已領取/ })).toHaveProperty("disabled", true);
  expect(claim).toHaveBeenCalledExactlyOnceWith("A", 1);
});

it("links all three mobile cards to their existing top-up amount without submitting checkout", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  readFirstPurchase.mockResolvedValue({ plans: [], claimedDays: [] });
  const { container } = render(<FarmFirstPurchaseRewards api={api} />);
  await vi.waitFor(() => {
    for (const [id, price, packageId] of [["A", "390", "crystal_60"], ["B", "990", "crystal_180"], ["C", "1,790", "crystal_360"]]) {
      const link = screen.getByRole("link", { name: new RegExp(id + ".*" + price) });
      expect(link.getAttribute("href")).toBe("/top-up#package-" + packageId);
      expect(link.getAttribute("target")).toBe("_top");
    }
  });
  expect(container.querySelector('form[action="/api/checkout/create"]')).toBeNull();
});

it.each([false, true])("shows the server-entitled tier without blocking another top-up (wide=%s)", async (wide) => {
  vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }));
  readFirstPurchase.mockResolvedValue(eligibleA());
  render(<FarmFirstPurchaseRewards api={api} />);
  const badge = await screen.findByText("已享首儲");
  const article = screen.getByRole("article", { name: /^A / });
  expect(article.contains(badge)).toBe(true);
  expect(screen.getAllByText("已享首儲")).toHaveLength(1);
  expect(within(article).getByRole("link", {name: /我要儲值/}).getAttribute("href")).toBe("/top-up#package-crystal_60");
  if (wide) {
    fireEvent.click(screen.getByRole("tab", { name: /990/ }));
    expect(screen.getByRole("tab", { name: /390.*已享首儲/ })).toBeTruthy();
    expect(within(screen.getByRole("article", { name: /^B / })).queryByText("已享首儲")).toBeNull();
  }
});
