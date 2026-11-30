// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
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

it("only schedules scene ticks while there is a live deadline", () => {
  vi.useFakeTimers();
  const interval = vi.spyOn(globalThis, "setInterval");
  const refresh = vi.fn();
  const view = (activeFormationExpiresAt?: number) => (
    <FarmSceneInteractionLayer plots={[]}
      state={{ pots: [], decor: [], activeFormation: "FORMATION_PREMIUM_V2", activeFormationExpiresAt }}
      ownerLabel="驗收" busy={false} onRefresh={refresh} />
  );
  try {
    const screen = render(view());
    expect(interval).not.toHaveBeenCalled();
    screen.rerender(view(Date.now() + 2000));
    expect(interval).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(2000));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cleanup();
    interval.mockRestore();
    vi.useRealTimers();
  }
});

it("catches up immediately after returning from a suspended background tab", () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const deadline = Date.now() + 5000;
  const plot = {
    id: 0, unlocked: true, state: "growing", growthEndTime: deadline,
    plantCount: 20, growthHours: 4,
  } as Plot;
  try {
    const screen = render(<FarmSceneInteractionLayer plots={[plot]}
      state={{ ...expired, activeFormationExpiresAt: deadline, pets: {
        owned: ["尋星犬"], activePetId: "尋星犬", activeUntil: deadline ?? null,
      } }}
      ownerLabel="驗收" busy={false} onRefresh={refresh} />);
    expect(screen.getByRole("button", { name: "微芒凡土，生長中" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "尋星犬・活動中" })).toBeTruthy();
    vi.setSystemTime(deadline + 60_000);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.getByRole("button", { name: "微芒凡土，已成熟" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "尋星犬・休息中" })).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("starts ticking for a new crop and reactivated pet and formation after prolonged idle", () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const view = (deadline?: number) => (
    <FarmSceneInteractionLayer plots={[{
      id: 0, unlocked: true, state: deadline ? "growing" : "empty",
      growthEndTime: deadline ?? null, plantCount: deadline ? 20 : 0, growthHours: 4,
    } as Plot]}
      state={{ ...expired, activeFormationExpiresAt: deadline, pets: {
        owned: ["尋星犬"], activePetId: "尋星犬", activeUntil: deadline ?? null,
      } }}
      ownerLabel="驗收" busy={false} onRefresh={refresh} />
  );
  try {
    const screen = render(view());
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(Date.now() + 3600_000);
    screen.rerender(view(Date.now() + 2000));
    expect(screen.getByRole("button", { name: "微芒凡土，生長中" }).textContent).toMatch(/1\s*分/);
    expect(screen.getByRole("button", { name: "尋星犬・活動中" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "微芒凡土，已成熟" })).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
    screen.rerender(view(Date.now() + 2000));
    expect(screen.getByRole("button", { name: "尋星犬・活動中" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
