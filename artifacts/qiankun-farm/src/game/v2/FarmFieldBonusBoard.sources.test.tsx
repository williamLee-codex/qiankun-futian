// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { FarmFieldBonusBoard } from "./FarmFieldBonusBoard";
import { FarmV2ApiError } from "./farmV2ApiClient";
import type { WorkshopWarehouse } from "./workshopRuntime";

const now = Date.parse("2026-12-10T00:30:00Z");
const warehouse = {
  seeds: {1:0,2:0,3:0,4:0,5:0,6:0}, crops: {1:0,2:0,3:0,4:0,5:0,6:0},
} satisfies WorkshopWarehouse;
const props = { open: true, onOpenChange: vi.fn(), onReturnFocus: vi.fn(), warehouse, plots: [], firstEntered: null };
const iso = (hours: number) => new Date(now + hours * 3600_000).toISOString();
const event = { id: "only-synthetic", title: "合成測試節慶", status: "published", source: "inbox", applied: true, startsAt: iso(-1), endsAt: iso(1), growthPercent: 4, harvestPercent: 5 };
const sources = () => within(screen.getByText("活動加成").closest("dl")!);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("shows the three requested rows without inventing unconfirmed rewards", () => {
  render(<FarmFieldBonusBoard {...props} />);
  expect(sources().getByText("活動加成")).toBeTruthy();
  expect(sources().getByText("好友加成")).toBeTruthy();
  expect(sources().getByText("符咒加成")).toBeTruthy();
  expect(sources().getAllByText("目前未生效").length).toBeGreaterThanOrEqual(3);
  expect(screen.queryByRole("progressbar")).toBeNull();
});
it("renders active server-owned windows, confirmed friend counts, and per-plot talismans, not global double", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const readBonusSources = vi.fn(async () => ({
    fieldBonusSources: {
      friendship: {activeFriendCount: 17, applied: true, growthPercent: 3, harvestPercent: 3},
      activities: [
        event, {...event, id: "expired", title: "截止的活動", endsAt: iso(-0.5)},
        {...event, id: "future", title: "未開始活動", startsAt: iso(0.5)},
        {...event, id: "draft", title: "草稿活動", status: "draft"},
        {...event, id: "not-applied", title: "尚未核定的百分比", applied: false, growthPercent: 99},
      ],
    },
  }));
  render(<FarmFieldBonusBoard {...props} readBonusSources={readBonusSources}
    activeTalismans={{ protectionExpiresAt: iso(0.5), doubleLandIds: [5, 1, 1, 6, 7] }} />);
  await waitFor(() => expect(sources().getByText("合成測試節慶")).toBeTruthy());
  expect(readBonusSources).toHaveBeenCalledTimes(1);
  expect(sources().getByText("17 位有效好友")).toBeTruthy();
  expect(sources().getByText("六田生長速度 +3% · 收成 +3%")).toBeTruthy();
  expect(sources().getByText(/保護符.*30分/)).toBeTruthy();
  expect(sources().getByText(/雙倍符.*額外給原始數量一次/)).toBeTruthy();
  expect(sources().getByText(/^作用田：/).textContent).toBe("作用田：翡翠凡土、朱砂聖土");
  expect(sources().queryByText("截止的活動")).toBeNull();
  expect(sources().queryByText("未開始活動")).toBeNull();
  expect(sources().queryByText("草稿活動")).toBeNull();
  expect(sources().queryByText(/99%/)).toBeNull();
  expect(screen.getByText("既有合計").parentElement?.textContent).not.toContain("+100%");
});
it("handles an old endpoint with no cached rewards and no inactive charms", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const readBonusSources = vi.fn(async () => { throw new Error("NOT_AVAILABLE"); });
  render(<FarmFieldBonusBoard {...props} readBonusSources={readBonusSources}
    activeTalismans={{ protectionExpiresAt: iso(0), doubleLandIds: [] }} />);
  await waitFor(() => expect(readBonusSources).toHaveBeenCalledTimes(1));
  expect(sources().getAllByText("目前未生效").length).toBeGreaterThanOrEqual(3);
  expect(sources().queryByText(/雙倍符|保護符/)).toBeNull();
});


it("retains the current authenticated state projection only when the dedicated route is missing", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const unavailable = vi.fn(async () => { throw new FarmV2ApiError(404, "NOT_FOUND"); });
  const state = { friendship: { activeFriendCount: 11, applied: false, growthPercent: 99, harvestPercent: 99 } };
  render(<FarmFieldBonusBoard {...props} fieldBonusSources={state} readBonusSources={unavailable} />);
  await waitFor(() => expect(unavailable).toHaveBeenCalledTimes(1));
  expect(sources().getByText("11 位有效好友")).toBeTruthy();
  expect(sources().queryByText(/99%/)).toBeNull();
});

it("drops a stale applied percentage when the verified bridge fails", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const readBonusSources = vi.fn(async () => { throw new FarmV2ApiError(503, "AUTHORITY_UNAVAILABLE"); });
  render(<FarmFieldBonusBoard {...props} readBonusSources={readBonusSources}
    fieldBonusSources={{friendship:{activeFriendCount:15,applied:true,growthPercent:3,harvestPercent:3},activities:[]}} />);
  await waitFor(() => expect(sources().getByText("好友資料暫無法確認")).toBeTruthy());
  expect(sources().queryByText("15 位有效好友")).toBeNull();
  expect(sources().queryByText(/六田生長速度 \+3%/)).toBeNull();
});
