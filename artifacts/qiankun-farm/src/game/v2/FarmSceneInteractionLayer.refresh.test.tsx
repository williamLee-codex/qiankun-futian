// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Plot } from "../types";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const expired = {
  pots: [], decor: [], activeFormation: "FORMATION_PREMIUM_V2",
  activeFormationExpiresAt: Date.now() - 1000,
};

it("requests an expired formation once and does not consume a new expiry while busy", () => {
  const refresh = vi.fn();
  const view = (state = expired, busy = false) => (
    <FarmSceneInteractionLayer plots={[]} state={state} ownerLabel="驗收"
      busy={busy} onRefresh={() => refresh()} />
  );
  const screen = render(view());
  expect(refresh).toHaveBeenCalledTimes(1);
  screen.rerender(view());
  expect(refresh).toHaveBeenCalledTimes(1);
  const next = { ...expired, activeFormationExpiresAt: expired.activeFormationExpiresAt - 1 };
  screen.rerender(view(next, true));
  expect(refresh).toHaveBeenCalledTimes(1);
  screen.rerender(view(next));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("coalesces maturity and formation expiry into one authoritative refresh", () => {
  const refresh = vi.fn();
  const growing: Plot = {
    id: 0, name: "微芒凡土", unlocked: true, unlockCoins: null, unlockCrystals: null,
    state: "growing", plantCount: 20, growthEndTime: Date.now() - 1000, maxSeeds: 20,
    cropId: "yaojin", cropName: "曜金粟", seedName: "曜金種子", cropEmoji: "🌾",
    harvestCount: 20, seedBuyRate: "", growthHours: 4, yieldCrystal: false,
    readyAt: null, borrowable: false,
  };
  render(<FarmSceneInteractionLayer plots={[growing]} state={expired} ownerLabel="驗收"
    busy={false} onRefresh={refresh} />);
  expect(refresh).toHaveBeenCalledTimes(1);
});
