// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
import { SCENE_LAYOUTS } from "./sceneInteractionRuntime";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

for (const variant of ["desktop", "mobile"] as const) {
  it(`limits the active Taixu button to the visible platform (${variant})`, () => {
    vi.stubGlobal("matchMedia", () => ({ matches: variant === "desktop", addEventListener() {}, removeEventListener() {} }));
    const onSection = vi.fn();
    render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], activeFormation: "FORMATION_PREMIUM_V2", activeFormationExpiresAt: null }} ownerLabel="我的福田" busy={false} onSection={onSection} />);
    const button = screen.getByRole("button", { name: /太虛星河大陣運作中.*開啟護陣管理/ });
    const overlay = screen.getByRole("status", { name: /護陣運作中：太虛星河大陣/ });
    for (const edge of ["left", "top", "width", "height"] as const) {
      expect(button.style[edge]).toBe(overlay.style[edge]);
    }
    expect(button.style.clipPath).toBe("ellipse(50% 50%)");
    fireEvent.click(button);
    expect(onSection).toHaveBeenCalledExactlyOnceWith("護陣");
  });
}
for (const state of [
  { activeFormation: null, activeFormationExpiresAt: null },
  { activeFormation: "FORMATION_PREMIUM_V2", activeFormationExpiresAt: 0 },
  { activeFormation: "FORMATION_XUANLING_188", activeFormationExpiresAt: null },
  { activeFormation: "FORMATION_JIUXIAO_288", activeFormationExpiresAt: null },
]) {
  it(`retains the ordinary formation button for ${JSON.stringify(state)}`, () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    render(<FarmSceneInteractionLayer plots={[]} state={{ pots: [], decor: [], ...state }} ownerLabel="我的福田" busy={false} onSection={vi.fn()} />);
    const button = screen.getByRole("button", { name: /開啟護陣管理/ });
    const { x, y, w, h } = SCENE_LAYOUTS.desktop.formation;
    expect([button.style.left, button.style.top, button.style.width, button.style.height]).toEqual([x, y, w, h].map(n => n + "%"));
    expect(button.style.clipPath).toBe("");
  });
}
