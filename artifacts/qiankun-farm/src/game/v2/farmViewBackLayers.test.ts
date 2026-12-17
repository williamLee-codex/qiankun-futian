import { describe, expect, it, vi } from "vitest";
import { closeTopLayer } from "./farmAndroidBack";
import { farmBackLayers } from "./farmViewBackLayers";

describe("farm back surfaces", () => {
  it("closes a dialog above the panel before the panel itself", () => {
    const closePanel = vi.fn(), closeWallet = vi.fn(), closeLand = vi.fn();
    const back = farmBackLayers([
      { name: "panel", open: true, close: closePanel },
      { name: "wallet", open: true, close: closeWallet },
      { name: "land", open: true, close: closeLand },
    ]);
    expect(closeTopLayer(back.layers, back.isOpen)).toBe("land");
    expect(closeLand).toHaveBeenCalledTimes(1);
    expect(closeWallet).not.toHaveBeenCalled();
    expect(closePanel).not.toHaveBeenCalled();
  });

  it("skips surfaces that are not open", () => {
    const closeWallet = vi.fn(), closePanel = vi.fn();
    const back = farmBackLayers([
      { name: "panel", open: true, close: closePanel },
      { name: "wallet", open: false, close: closeWallet },
    ]);
    expect(closeTopLayer(back.layers, back.isOpen)).toBe("panel");
    expect(closeWallet).not.toHaveBeenCalled();
  });

  it("falls through to the host when no farm surface is open", () => {
    const back = farmBackLayers([
      { name: "panel", open: false, close: vi.fn() },
      { name: "wallet", open: false, close: vi.fn() },
    ]);
    expect(closeTopLayer(back.layers, back.isOpen)).toBeNull();
  });

  it("reports an unknown surface as closed", () => {
    const back = farmBackLayers([{ name: "panel", open: true, close: vi.fn() }]);
    expect(back.isOpen("wallet")).toBe(false);
    expect(back.isOpen("panel")).toBe(true);
  });
});
