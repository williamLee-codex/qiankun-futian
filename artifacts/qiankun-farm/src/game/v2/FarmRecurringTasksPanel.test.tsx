// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FarmRecurringTasksPanel } from "./FarmRecurringTasksPanel";
import type { FarmRecurringTaskSnapshot } from "./recurringTaskTypes";

it("shows both periods, disables unavailable mechanics, and submits the displayed period key", async () => {
  const snapshot: FarmRecurringTaskSnapshot = {
    status: "ready", dailyKey: "2026-12-08", weeklyKey: "2026-12-07", hasUnclaimed: true,
    daily: [{ id: "plant", target: 1, progress: 1, available: true, complete: true, claimed: false, eligible: true, reward: { item: "coins", quantity: 3 } }],
    weekly: [{ id: "talisman", target: 3, progress: 0, available: false, complete: false, claimed: false, eligible: false, reward: { item: "random_yellow_pot", quantity: 2 } }],
  };
  const claim = vi.fn(async () => ({ ...snapshot, status: "period_changed" as const }));
  render(<FarmRecurringTasksPanel snapshot={snapshot} claim={claim} onSnapshot={vi.fn()} onRefresh={vi.fn()} />);
  const weekly = screen.getByRole("tab", { name: "每週任務" });
  fireEvent.click(weekly);
  expect(within(screen.getByRole("tabpanel")).getByText("功能尚未開放")).toBeTruthy();
  expect(screen.getByRole("button", { name: "尚未開放" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("tab", { name: "每日任務" }));
  fireEvent.click(screen.getByRole("button", { name: "領取播種獎勵" }));
  expect(await screen.findByText("任務週期已更新，請確認新的進度。")).toBeTruthy();
  expect(claim).toHaveBeenCalledWith("daily", "plant", "2026-12-08");
  expect(screen.queryByRole("progressbar")).toBeNull();
});
it("keeps the modern daily panel usable without exposing the new weekly claims during transition", () => {
  const snapshot: FarmRecurringTaskSnapshot = {
    status: "ready", dailyKey: "2026-12-09", weeklyKey: "2026-12-07",
    weeklyLegacy: true, hasUnclaimed: false, daily: [], weekly: [],
  };
  const harness = render(<FarmRecurringTasksPanel snapshot={snapshot} claim={vi.fn()} onSnapshot={vi.fn()} onRefresh={vi.fn()} />);
  const tabs = within(within(harness.container).getByRole("tablist")).getAllByRole("tab");
  expect(tabs).toHaveLength(1);
  fireEvent.keyDown(tabs[0]!, {key: "ArrowRight"});
  expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
  expect(within(harness.container).getByRole("tabpanel")).toBeTruthy();
});
