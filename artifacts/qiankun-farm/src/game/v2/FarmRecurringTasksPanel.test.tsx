// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmRecurringTasksPanel } from "./FarmRecurringTasksPanel";
import type { FarmRecurringTaskSnapshot } from "./recurringTaskTypes";

afterEach(cleanup);
const snapshot: FarmRecurringTaskSnapshot = {
  status:"ready", dailyKey:"2026-12-08", weeklyKey:"2026-12-07", hasUnclaimed:true, weeklyClaimOpen:true,
  daily:[], weekly:[
    {id:"all",target:6,progress:6,available:true,complete:true,claimed:false,eligible:true,reward:{item:"coins",quantity:50}},
    {id:"visit",target:10,progress:10,available:true,complete:true,claimed:true,eligible:false,reward:{item:"farm_protection_1h",quantity:8}},
  ],
};

it("shows original rewards and verified progress, with 50 coins as the last weekly reward", async () => {
  const claim = vi.fn(async () => ({ ...snapshot, status:"period_changed" as const }));
  const updated=vi.fn();
  render(<FarmRecurringTasksPanel snapshot={snapshot} claim={claim} onSnapshot={updated} onRefresh={vi.fn()} />);
  const weekly=screen.getByRole("region",{name:"每週任務"});
  const rows=within(weekly).getAllByRole("listitem");
  expect(within(rows[0]!).getByText("農田1小時保護符 ×8")).toBeTruthy();
  expect(within(rows[0]!).getByLabelText("完成 10／10")).toBeTruthy();
  expect(within(rows[0]!).getByRole("button",{name:"已領取"})).toHaveProperty("disabled",true);
  expect(within(rows.at(-1)!).getByText("金幣 ×50")).toBeTruthy();
  expect(rows.at(-1)!.querySelector("img")?.src).toMatch(/reward-coins.webp$/);
  fireEvent.click(screen.getByRole("button",{name:"領取每週全完成獎勵"}));
  expect(await screen.findByText("週期已更新，請確認新的進度。")).toBeTruthy();
  expect(claim).toHaveBeenCalledWith("weekly","all","2026-12-07");
  expect(updated).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
});
it("displays this week's live progress before scheduled claim opening", () => {
  const claim=vi.fn();
  render(<FarmRecurringTasksPanel snapshot={{...snapshot,weeklyClaimOpen:false}} claim={claim} onSnapshot={vi.fn()} onRefresh={vi.fn()} />);
  expect(screen.getByLabelText("完成 10／10")).toBeTruthy();
  expect(screen.getByRole("button",{name:"尚未開放"})).toHaveProperty("disabled",true);
  expect(claim).not.toHaveBeenCalled();
});
