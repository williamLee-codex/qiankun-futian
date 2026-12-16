// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmCaveDisplayBrowser } from "./FarmCaveLingyunPanel";
import type { CaveLingyunSnapshot } from "./caveLingyunSnapshot";
afterEach(cleanup);
const snapshot:CaveLingyunSnapshot={total:110,lightTier:5,displayed:[],slots:[{slot:1,threshold:0,unlocked:true},{slot:6,threshold:100,unlocked:true}],unlockedCount:6,nextRequired:null};
const mock = () => ({
  contributionRef:()=>{},onClose:vi.fn(),onBrowse:vi.fn(),onContributions:vi.fn(),onManage:vi.fn(),onChooseDecor:vi.fn(),
});
it("sets artwork apart from the place action, and sends the currently selected slot", () => {
  const props=mock();
  render(<FarmCaveDisplayBrowser {...props} snapshot={snapshot} selection={1} busy={false} />);
  expect(document.querySelector(".farm-cave-display-emblem")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"放置陳設品"}));
  expect(props.onChooseDecor).toHaveBeenCalledWith(1, expect.any(HTMLButtonElement));
});
it("shows the fixed sixth title and a separate item name; chooses change only if occupied", () => {
  const props=mock();
  render(<FarmCaveDisplayBrowser {...props} snapshot={snapshot} selection={6} busy={false} decorName="乾坤豐穰鼎" />);
  expect(screen.getByRole("heading",{name:"限定陳設位"})).toBeTruthy();
  expect(screen.getByText("乾坤豐穰鼎")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"更換陳設品"}));
  expect(props.onChooseDecor).toHaveBeenCalledWith(6, expect.any(HTMLButtonElement));
});

it("uses the approved two-image dashboard only for owner placement and preserves live actions", () => {
  const props=mock();
  render(<FarmCaveDisplayBrowser {...props} snapshot={snapshot} selection={1} busy={false} />);
  const desktop=document.querySelector<HTMLImageElement>(".farm-cave-dashboard-background img");
  const mobile=document.querySelector<HTMLSourceElement>(".farm-cave-dashboard-background source");
  expect(desktop?.getAttribute("src")).toContain("images/farm/cave-display-dashboard/desktop.webp");
  expect(mobile?.getAttribute("srcset")).toContain("images/farm/cave-display-dashboard/mobile.webp");
  expect(screen.getByText("110／120")).toBeTruthy();
  expect(screen.getByText("第 1 位／2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"上一個展示位"}));
  expect(props.onBrowse).toHaveBeenCalledWith(-1);
  fireEvent.click(screen.getByRole("button",{name:"關閉展示位面板"}));
  expect(props.onClose).toHaveBeenCalledOnce();
});

it("shows the approved acquisition text and the threshold while locked", () => {
  const props = mock();
  const { rerender } = render(<FarmCaveDisplayBrowser {...props} snapshot={snapshot} selection={1} busy={false}
    acquisition="琳琅閣陳設，可從已持有的陳設品中選取。" />);
  expect(screen.getByText("琳琅閣陳設，可從已持有的陳設品中選取。")).toBeTruthy();
  rerender(<FarmCaveDisplayBrowser {...props} snapshot={snapshot} selection={1} busy={false} />);
  expect(screen.getByText("可從已持有的陳設品中選取。")).toBeTruthy();
  const locked = { ...snapshot, slots: [{ slot: 1, threshold: 0, unlocked: true }, { slot: 6, threshold: 100, unlocked: false }] };
  rerender(<FarmCaveDisplayBrowser {...props} snapshot={locked} selection={6} busy={false} />);
  expect(screen.getByText("洞府靈韻達 100 後解鎖，解鎖前不可放置。")).toBeTruthy();
  expect((screen.getByRole("button", { name: "放置陳設品" }) as HTMLButtonElement).disabled).toBe(true);
});

it("walks all six slots through the carousel without losing the selection", () => {
  const props = mock();
  const six = { ...snapshot, slots: [0, 20, 40, 60, 80, 100].map((threshold, index) =>
    ({ slot: index + 1, threshold, unlocked: true })) };
  render(<FarmCaveDisplayBrowser {...props} snapshot={six} selection={1} busy={false} />);
  expect(screen.getByText("第 1 位／6")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "下一個展示位" }));
  expect(props.onBrowse).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getByRole("button", { name: "上一個展示位" }));
  expect(props.onBrowse).toHaveBeenCalledWith(-1);
});
