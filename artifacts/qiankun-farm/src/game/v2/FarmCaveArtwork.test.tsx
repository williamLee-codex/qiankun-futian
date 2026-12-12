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
