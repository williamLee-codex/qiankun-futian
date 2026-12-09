// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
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
  expect(screen.getByRole("status", { name: /護陣運作中：太虛星河大陣/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "進入洞府" }));
  expect(screen.getByAltText(/洞府內景/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /洞府陳設位/ })).toHaveLength(6);
  expect(document.querySelector(".farm-v2-cave-formation,.farm-v2-cave-formation-aura,.farm-v2-formation-gate")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回農場" }));
  expect(screen.getByRole("status", { name: /護陣運作中：太虛星河大陣/ })).toBeTruthy();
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
