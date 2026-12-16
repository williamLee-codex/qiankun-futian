// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { closeTopLayer, type BackLayer } from "./farmAndroidBack";

const open = (names: string[]) => (name: string) => names.includes(name);

describe("farm back stack", () => {
  const layers: BackLayer[] = [
    { name: "panel", close: vi.fn() },
    { name: "hallVisit", close: vi.fn() },
    { name: "charm", close: vi.fn() },
  ];

  it("closes the topmost open layer only", () => {
    const charm = vi.fn();
    const stack = [{ name: "panel", close: vi.fn() }, { name: "charm", close: charm }];
    expect(closeTopLayer(stack, open(["panel", "charm"]))).toBe("charm");
    expect(charm).toHaveBeenCalledTimes(1);
  });

  it("falls through when nothing is open", () => {
    const stack = layers.map(layer => ({ ...layer, close: vi.fn() }));
    expect(closeTopLayer(stack, open([]))).toBeNull();
    for (const layer of stack) expect(layer.close).not.toHaveBeenCalled();
  });

  it("walks the farm's own order: mail, then charm, then panel", () => {
    const order = ["panel", "hallVisit", "linlang", "caveBag", "upgrade", "voucher", "charm", "mail"];
    const stillOpen = new Set(["panel", "charm", "mail"]);
    const layers: BackLayer[] = order.map(name => ({
      name, close: () => { stillOpen.delete(name); },
    }));
    expect(closeTopLayer(layers, name => stillOpen.has(name))).toBe("mail");
    expect(closeTopLayer(layers, name => stillOpen.has(name))).toBe("charm");
    expect(closeTopLayer(layers, name => stillOpen.has(name))).toBe("panel");
    // Everything closed: the next press belongs to the host, so nothing runs.
    expect(closeTopLayer(layers, name => stillOpen.has(name))).toBeNull();
    expect([...stillOpen]).toEqual([]);
  });

  it("ignores layers that are not open", () => {
    const panel = vi.fn();
    expect(closeTopLayer([{ name: "panel", close: panel }], open(["hallVisit"]))).toBeNull();
    expect(panel).not.toHaveBeenCalled();
  });
});
