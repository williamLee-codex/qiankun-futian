// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FarmInventoryPanel } from "./FarmInventoryPanel";
import type { InventorySlot } from "./warehousePanelInventory";

const items: InventorySlot[] = [
  { id: "seed-1", name: "曜金種子", quantity: 12, category: "種子",
    icon: "/images/farm/items/seeds/seed-1.png", description: "對應靈田播種。",
    detail: { source: "由福田耕作購入。", limit: "只能用於對應農田。" } },
  { id: "double_harvest", name: "收成雙倍符", quantity: 2, category: "道具",
    icon: "/images/farm/items/double-harvest.webp", description: "第一至第五田。",
    detail: { use: "確認後使用。", limit: "第六田不適用。" } },
];
let mobile = false;
const mediaQuery = { get matches() { return mobile; }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
beforeEach(() => {
  mobile = false;
  vi.stubGlobal("matchMedia", () => mediaQuery);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  vi.stubGlobal("PointerEvent", MouseEvent);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("shows the same detailed card in warehouse and bag on desktop hover or keyboard focus", () => {
  for (const kind of ["warehouse", "treasure-bag"] as const) {
    const { unmount } = render(<FarmInventoryPanel kind={kind} items={items} unavailable={false} onClose={vi.fn()} />);
    const seed = screen.getByRole("button", {name: /曜金種子/});
    fireEvent.mouseEnter(seed);
    const card = screen.getByRole("tooltip");
    expect(within(card).getByRole("heading", {name:"曜金種子"})).toBeTruthy();
    expect(within(card).getByRole("img", {name:"曜金種子"}).getAttribute("src")).toBe(items[0].icon);
    expect(within(card).getByText("由福田耕作購入。")).toBeTruthy();
    expect(within(card).getByText("12")).toBeTruthy();
    expect(seed.getAttribute("aria-describedby")).toBe(card.id);
    fireEvent.mouseLeave(seed);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => seed.focus());
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.keyDown(seed, {key: "Escape"});
    expect(screen.queryByRole("tooltip")).toBeNull();
    unmount();
  }
});

it("long press previews without using, outside dismisses and a fresh tap still uses", () => {
  vi.useFakeTimers();
  mobile = true;
  const onUse = vi.fn();
  render(<FarmInventoryPanel kind="treasure-bag" items={items} unavailable={false} onClose={vi.fn()} canUse={() => true} onUse={onUse} />);
  const charm = screen.getByRole("button", {name: /收成雙倍符/});
  fireEvent.pointerDown(charm, {clientX: 20, clientY: 20});
  act(() => vi.advanceTimersByTime(500));
  fireEvent.pointerUp(charm);
  fireEvent.click(charm);
  expect(onUse).not.toHaveBeenCalled();
  expect(within(screen.getByRole("tooltip")).getByText("第六田不適用。")).toBeTruthy();
  fireEvent.pointerDown(screen.getByRole("dialog"));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerDown(charm);
  fireEvent.pointerUp(charm);
  fireEvent.click(charm);
  expect(onUse).toHaveBeenCalledOnce();
});

it("cancels preview when the finger moves before the hold completes", () => {
  vi.useFakeTimers();
  mobile = true;
  render(<FarmInventoryPanel kind="warehouse" items={items} unavailable={false} onClose={vi.fn()} />);
  const seed = screen.getByRole("button", {name: /曜金種子/});
  fireEvent.pointerDown(seed, {clientX: 20, clientY: 20});
  fireEvent.pointerMove(seed, {clientX: 45, clientY: 42});
  act(() => vi.advanceTimersByTime(500));
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("does not activate another item when a touch dismisses the preview from outside", () => {
  vi.useFakeTimers();
  mobile = true;
  const onUse = vi.fn();
  render(<FarmInventoryPanel kind="treasure-bag" items={items} unavailable={false} onClose={vi.fn()} canUse={() => true} onUse={onUse} />);
  const seed = screen.getByRole("button", {name: /曜金種子/});
  const charm = screen.getByRole("button", {name: /收成雙倍符/});
  fireEvent.pointerDown(seed);
  act(() => vi.advanceTimersByTime(500));
  fireEvent.pointerUp(seed);
  fireEvent.click(seed);
  expect(screen.getByRole("tooltip")).toBeTruthy();
  fireEvent.pointerDown(charm);
  fireEvent.pointerUp(charm);
  fireEvent.click(charm);
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(onUse).not.toHaveBeenCalled();
});

it.each(["warehouse", "treasure-bag"] as const)("keeps the hovered %s item's entire slot clear", kind => {
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("farm-art-inventory")) return new DOMRect(100, 70, 800, 540);
    if (this.classList.contains("farm-inventory-item")) return new DOMRect(241, 250, 85, 64);
    if (this.classList.contains("farm-inventory-detail-card")) return new DOMRect(0, 0, 390, 220);
    return new DOMRect();
  });
  try {
    render(<FarmInventoryPanel kind={kind} items={items} unavailable={false} onClose={vi.fn()} />);
    fireEvent.mouseEnter(screen.getByRole("button", {name: /曜金種子/}));
    const card = screen.getByRole("tooltip") as HTMLElement;
    expect(card.dataset.side).toBe("right");
    expect(Number.parseFloat(card.style.left) + 100).toBeGreaterThanOrEqual(326 + 8);
  } finally { rect.mockRestore(); }
});

it("uses the available empty space instead of covering the neighbouring icon", () => {
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("farm-art-inventory")) return new DOMRect(100, 70, 780, 580);
    if (this.getAttribute("aria-label")?.startsWith("曜金種子")) return new DOMRect(210, 190, 84, 66);
    if (this.getAttribute("aria-label")?.startsWith("收成雙倍符")) return new DOMRect(315, 190, 84, 66);
    if (this.classList.contains("farm-inventory-detail-card")) return new DOMRect(0, 0, 390, 220);
    return new DOMRect();
  });
  try {
    render(<FarmInventoryPanel kind="warehouse" items={items} unavailable={false} onClose={vi.fn()} />);
    fireEvent.mouseEnter(screen.getByRole("button", {name: /曜金種子/}));
    const card = screen.getByRole("tooltip") as HTMLElement;
    const x = Number.parseFloat(card.style.left) + 100, y = Number.parseFloat(card.style.top) + 70;
    expect(x + 390 <= 315 || x >= 399 || y + 220 <= 190 || y >= 256).toBe(true);
  } finally { rect.mockRestore(); }
});
