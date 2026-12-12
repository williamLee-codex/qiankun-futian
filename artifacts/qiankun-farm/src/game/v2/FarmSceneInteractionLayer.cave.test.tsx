// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
import { readCaveLingyunSnapshot } from "./caveLingyunSnapshot";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  { desktop: true, other: [34.5, 40.3, 45.7, 65.8, 71.5] },
  { desktop: false, other: [350, 394, 445, 602, 642] },
])("keeps the Tian Shu pedestal and the neighboring seats anchored within their measured layout ($desktop)", ({desktop, other}) => {
  vi.stubGlobal("matchMedia", () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
  const {container} = render(<FarmSceneInteractionLayer plots={[]} state={{pots: [], decor: [], activeFormation: null}}
    ownerLabel="我的福田" busy={false} />);
  const seats = Array.from(container.querySelectorAll<HTMLButtonElement>(".farm-v2-platform-pot"));
  const xs = seats.map(seat => Number.parseFloat(seat.style.left));
  expect(xs.filter((_,i) => i !== 3).map(x => desktop ? x : Math.round(x * 941 / 100))).toEqual(other);
  if (desktop) expect(xs[4] - xs[3]).toBeCloseTo(xs[5] - xs[4], 1);
  else expect(Math.round(xs[3] * 941 / 100)).toBe(555);
  expect(seats[3].querySelector(".farm-v2-approved-pedestal")).toBeTruthy();
});

const lingyun = readCaveLingyunSnapshot({
  total: 10, max: 120, lightTier: 0,
  displayed: [1, 1, 1, 2, 2, 3].map((contribution, i) => ({ species: i + 1, grade: "黃", contribution })),
  slots: [0, 20, 40, 60, 80, 100].map((threshold, i) => ({ slot: i + 1, threshold, unlocked: i === 0 })),
  unlockedCount: 1, nextRequired: 10,
})!;

it.each([true, false])("only shows private Lingyun inside and browses the six real display positions (desktop=%s)", (desktop) => {
  vi.stubGlobal("matchMedia", () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
  const onSection = vi.fn();
  const props = {plots: [], state: {pots: [], decor: [{catalogId: "DF001", slot: 1}], activeFormation: null}, ownerLabel: "我的福田", busy: false, onSection};
  const { rerender } = render(<FarmSceneInteractionLayer {...props} caveLingyun={lingyun} />);
  expect(screen.queryByRole("button", {name: /靈韻/})).toBeNull();
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "進入洞府"}));
  const platforms = screen.getAllByRole("button", {name: /洞府陳設位/});
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
  expect(platforms.every(button => button.getAttribute("aria-pressed") === "false")).toBe(true);
  fireEvent.click(platforms[0]);
  const board = within(screen.getByRole("region", {name: "洞府靈韻與展示位"}));
  expect(board.getByText("10",{exact:true})).toBeTruthy();
  expect(board.queryByText("10／120")).toBeNull();
  expect(board.getByText("青石蒲團")).toBeTruthy();
  const selection = () => platforms.findIndex(b => b.getAttribute("aria-pressed") === "true") + 1;
  const check = (slot: number) => {
    expect(selection()).toBe(slot);
    expect(board.getByText(`第 ${slot} 位／6`)).toBeTruthy();
    expect(board.getByText(`門檻 ${(slot - 1) * 20} 靈韻`)).toBeTruthy();
  };
  check(1);
  fireEvent.click(board.getByRole("button", {name: "上一個展示位"}));
  check(6);
  expect(board.getByText("未解鎖")).toBeTruthy();
  expect((board.getByRole("button", {name: "管理陳設"}) as HTMLButtonElement).disabled).toBe(true);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    fireEvent.click(board.getByRole("button", {name: "下一個展示位"}));
    check(n);
  }
  fireEvent.click(platforms[2]);
  check(3);
  expect(onSection).not.toHaveBeenCalled();
  const more = {...lingyun, total: 60, unlockedCount: 4, nextRequired: 20,
    slots: lingyun.slots.map(slot => ({...slot, unlocked: slot.threshold <= 60}))};
  rerender(<FarmSceneInteractionLayer {...props} caveLingyun={more} />);
  check(3);
  expect(board.getByText("已解鎖")).toBeTruthy();
  fireEvent.click(board.getByRole("button", {name: "管理陳設"}));
  expect(onSection).toHaveBeenCalledExactlyOnceWith("洞府");
  fireEvent.click(board.getByRole("button", {name: "盆栽貢獻"}));
  expect(within(screen.getByRole("dialog", {name: "盆栽靈韻貢獻"})).getAllByRole("listitem")).toHaveLength(6);
  if (desktop) fireEvent.keyDown(document, {key: "Escape"});
  else fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", {name: "Close"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  check(3);
  fireEvent.click(screen.getByRole("button", {name: "返回農場"}));
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
});

it.each([true, false])("opens the selected slot directly from each of the six physical platforms (desktop=%s)", (desktop) => {
  vi.stubGlobal("matchMedia", () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
  render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: null }}
    ownerLabel="我的福田" busy={false} caveLingyun={lingyun} />);
  const entry = () => screen.getByRole("button", {name: "進入洞府"});
  const panel = () => screen.queryByRole("region", {name: "洞府靈韻與展示位"});
  for (const slot of [6, 2, 4, 1, 5, 3]) {
    fireEvent.click(entry());
    expect(panel()).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: new RegExp(`洞府陳設位 ${slot}：`)}));
    expect(within(panel()!).getByText(`第 ${slot} 位／6`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name: "返回農場"}));
  }
});

it("shows the unavailable message only after a display platform is chosen", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const onSection = vi.fn();
  const props = {plots: [], state: {pots: [], decor: [], activeFormation: null}, ownerLabel: "我的福田", busy: false, onSection};
  const {rerender} = render(<FarmSceneInteractionLayer {...props} caveLingyun={null} />);
  fireEvent.click(screen.getByRole("button", {name: "進入洞府"}));
  expect(screen.queryByText("暫時無法讀取洞府靈韻。")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: /洞府陳設位 4/}));
  expect(screen.getByText("暫時無法讀取洞府靈韻。")).toBeTruthy();
  expect(onSection).not.toHaveBeenCalled();
  rerender(<FarmSceneInteractionLayer {...props} caveLingyun={lingyun} />);
  expect(screen.getByText("第 4 位／6")).toBeTruthy();
});

it("leaves the private Lingyun control absent on a friend's cave visit", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<FarmSceneInteractionLayer plots={[]} state={{pots: [], decor: [], activeFormation: null}} ownerLabel="好友" busy={false} readOnly caveLingyun={lingyun} />);
  fireEvent.click(screen.getByRole("button", {name: "進入洞府"}));
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
  expect(screen.getAllByRole("button", {name: /洞府陳設位/}).every(x => (x as HTMLButtonElement).disabled)).toBe(true);
});
for (const desktop of [true, false]) {
  it(`restores six cave controls and returns to the farm (${desktop ? "desktop" : "mobile"})`, () => {
    vi.stubGlobal("matchMedia", () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
    const onSection = vi.fn();
    render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [{ catalogId: "DF001", slot: 1 }], activeFormation: null }} ownerLabel="我的福田" busy={false} onSection={onSection} />);
    fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
    expect(screen.getByAltText(/洞府內景/)).toBeTruthy();
    const slots = screen.getAllByRole("button", { name: /洞府陳設位/ });
    expect(slots).toHaveLength(6);
    expect(slots[0].textContent).toContain("青石蒲團");
    fireEvent.click(slots[0]);
    expect(onSection).toHaveBeenCalledWith("洞府");
    fireEvent.click(screen.getByRole("button", { name: "返回農場" }));
    expect(screen.queryByAltText(/洞府內景/)).toBeNull();
    expect(screen.getByRole("button", { name: "進入洞府" })).toBeTruthy();
  });
}
it("keeps cave display read-only for visitors", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const onSection = vi.fn();
  render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: null }} ownerLabel="好友" busy={false} readOnly onSection={onSection} />);
  fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
  for (const slot of screen.getAllByRole("button", { name: /洞府陳設位/ })) {
    expect((slot as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(slot);
  }
  expect(onSection).not.toHaveBeenCalled();
});

it("keeps the equipped guardian on the exterior only, leaving the cave scenery and controls intact", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: "FORMATION_PREMIUM_V2", activeFormationExpiresAt: null }} ownerLabel="我的福田" busy={false} onSection={vi.fn()} />);
  expect(document.querySelector(".farm-v2-formation-gate[aria-hidden=true] img")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
  expect(screen.getByAltText(/洞府內景/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /洞府陳設位/ })).toHaveLength(6);
  expect(document.querySelector(".farm-v2-cave-formation-aura,.farm-v2-formation-gate")).toBeNull();
  expect(screen.getByRole("button", { name: "靈陣" }).textContent).toBe("激活中");
  fireEvent.click(screen.getByRole("button", { name: "返回農場" }));
  expect(document.querySelector(".farm-v2-formation-gate[aria-hidden=true] img")).toBeTruthy();
});

it("shows no formation effect when nothing is equipped", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: null }} ownerLabel="我的福田" busy={false} onSection={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
  expect(screen.queryByRole("status", { name: /洞府場景特效/ })).toBeNull();
  expect(document.querySelector("img.farm-v2-cave-formation")).toBeNull();
});

it("keeps the occupied cave slot clear when showing its details", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("farm-v2-cave-viewport")) return new DOMRect(60, 70, 900, 530);
    if (this.classList.contains("farm-v2-decor")) return new DOMRect(801, 300, 90, 60);
    if (this.classList.contains("farm-inventory-detail-card")) return new DOMRect(0, 0, 300, 110);
    return new DOMRect();
  });
  try {
    render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [{ catalogId: "DF001", slot: 1 }], activeFormation: null }} ownerLabel="我的福田" busy={false} />);
    fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
    const slot = screen.getByRole("button", {name: /洞府陳設位 1：青石蒲團/});
    fireEvent.mouseEnter(slot);
    const card = screen.getByRole("tooltip") as HTMLElement;
    expect(card.textContent).toContain("青石蒲團");
    expect(card.dataset.side).toBe("left");
    expect(Number.parseFloat(card.style.left) + 60 + 300).toBeLessThanOrEqual(793);
    fireEvent.mouseLeave(slot);
    expect(screen.queryByRole("tooltip")).toBeNull();
  } finally { rect.mockRestore(); }
});

it.each([true, false])("closes the shared panel without leaving the cave (desktop=%s)", (desktop) => {
  vi.stubGlobal("matchMedia", () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
  render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: null }}
    ownerLabel="我的福田" busy={false} caveLingyun={lingyun} />);
  fireEvent.click(screen.getByRole("button", {name: "進入洞府"}));
  const first = screen.getByRole("button", {name: /洞府陳設位 6：/});
  fireEvent.click(first);
  const panel = () => screen.getByRole("region", {name: "洞府靈韻與展示位"});
  fireEvent.click(within(panel()).getByRole("button", {name: "關閉展示位面板"}));
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
  expect(screen.getByRole("button", {name: "返回農場"})).toBeTruthy();
  expect(document.activeElement).toBe(first);

  fireEvent.click(screen.getByRole("button", {name: /洞府陳設位 2：/}));
  expect(panel().textContent).toContain("第 2 位／6");
  expect(screen.getAllByRole("region", {name: "洞府靈韻與展示位"})).toHaveLength(1);
  fireEvent.keyDown(document, {key: "Escape"});
  expect(screen.queryByRole("region", {name: "洞府靈韻與展示位"})).toBeNull();
  expect(screen.getByRole("button", {name: "返回農場"})).toBeTruthy();
});
