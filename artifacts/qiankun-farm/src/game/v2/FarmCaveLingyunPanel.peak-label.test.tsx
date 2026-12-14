// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmCaveDisplayBrowser } from "./FarmCaveLingyunPanel";
const snapshot = {
  total: 120, lightTier: 5 as const, displayed: [], slots:[{slot:6,threshold:100,unlocked:true}],
  unlockedCount:6,nextRequired:null,
};
const noop=()=>{};
const path="/images/farm/peak-limited/farm_complete-divine.webp?v=20261214";
const setup=(embeddedLabel:boolean)=>{
  const art={path,grade:"神品",embeddedLabel:embeddedLabel ? true as const : undefined};
  return render(<FarmCaveDisplayBrowser snapshot={snapshot} selection={6} decorName="乾坤豐穰鼎" decorArt={art}
    busy={false} contributionRef={null} onClose={noop} onBrowse={noop}
    onContributions={noop} onManage={noop} onChooseDecor={noop}/>);
};
afterEach(cleanup);
it("lets the approved embedded plaque speak visually and keeps the item name in the accessibility tree",()=>{
  setup(true);
  expect(screen.getByText("乾坤豐穰鼎").closest(".sr-only")).not.toBeNull();
  expect(screen.queryByText("神品")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"放大查看乾坤豐穰鼎"}));
  const viewer=screen.getByRole("dialog",{name:"乾坤豐穰鼎"});
  expect(viewer.dataset.peakPortrait).toBe("true");
  expect(screen.getByRole("heading",{name:"乾坤豐穰鼎"}).closest(".sr-only")).not.toBeNull();
  expect(screen.getByRole("img",{name:"乾坤豐穰鼎"}).getAttribute("src")).toBe(path);
});
it("does not hide titles and grades on older or seasonal images without a plaque",()=>{
  setup(false);
  expect(screen.getByText("神品")).toBeTruthy();
  expect(screen.getByText("乾坤豐穰鼎").closest(".sr-only")).toBeNull();
});
