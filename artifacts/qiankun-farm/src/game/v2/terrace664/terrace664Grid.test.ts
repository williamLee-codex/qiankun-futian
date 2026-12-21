import { describe, expect, it } from "vitest";
import {
  buildLayer,
  layerCleared,
  layerColumns,
  mobileTranspose,
  neighbours,
  remainingBarrier,
  strikeableSlots,
  waterEdge,
} from "./terrace664Grid";
import { TERRACE_LAYERS } from "./terrace664Spec";

	function sealed(layer: number, hp = 120) {
  const geometry = buildLayer(layer);
  geometry.slots = geometry.slots.map((cell) => ({ ...cell, barrier: hp, cleared: false }));
  return geometry;
}

describe("terrace grid geometry", () => {
  it("keeps the approved column rule and layer 12 on 19×7", () => {
    expect(layerColumns(120)).toBe(19);
    const geometry = buildLayer(12);
    expect({ cols: geometry.cols, rows: geometry.rows }).toEqual({ cols: 19, rows: 7 });
    expect(geometry.slots).toHaveLength(120);
  });

  it("transposes layer 12 into 7×19 for phones without moving a slot", () => {
    const geometry = buildLayer(12);
    const mobile = mobileTranspose(geometry);
    expect({ cols: mobile.cols, rows: mobile.rows }).toEqual({ cols: 7, rows: 19 });
    expect(mobile.order.slice().sort((a, b) => a - b)).toEqual(geometry.slots.map((cell) => cell.slot));
    const cell = geometry.slots[mobile.order[0]];
    expect(cell.row).toBe(0);
  });

  it("links every cell to its four-way neighbours symmetrically", () => {
    for (const spec of TERRACE_LAYERS) {
      const geometry = buildLayer(spec.layer);
      for (const cell of geometry.slots) {
        for (const index of neighbours(geometry, cell.slot)) {
          expect(neighbours(geometry, index)).toContain(cell.slot);
          const other = geometry.slots[index];
          expect(Math.abs(other.row - cell.row) + Math.abs(other.col - cell.col)).toBe(1);
        }
      }
    }
  });

  it("opens only the water edge first and then every cleared neighbour", () => {
    const geometry = sealed(2);
    expect(strikeableSlots(geometry)).toEqual(waterEdge(geometry));
    const first = waterEdge(geometry)[0];
    geometry.slots = geometry.slots.map((cell) => (cell.slot === first ? { ...cell, barrier: 0, cleared: true } : cell));
    const now = strikeableSlots(geometry);
    expect(now).toContain(first + geometry.cols);
    expect(now).not.toContain(first);
  });

  it("reports the remaining 靈障 and the cleared state", () => {
    const geometry = sealed(1, 100);
    expect(remainingBarrier(geometry)).toBe(100 * geometry.slots.length);
    expect(layerCleared(geometry)).toBe(false);
    geometry.slots = geometry.slots.map((cell) => ({ ...cell, barrier: 0, cleared: true }));
    expect(remainingBarrier(geometry)).toBe(0);
    expect(layerCleared(geometry)).toBe(true);
  });

  it("rejects a layer outside the approved twelve", () => {
    expect(() => buildLayer(13)).toThrow("UNKNOWN_TERRACE_LAYER");
  });
});
