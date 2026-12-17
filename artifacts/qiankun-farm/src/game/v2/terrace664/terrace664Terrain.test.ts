import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SEALED_LAYERS,
  SEALED_TERRAIN_SHA256,
  SEALED_TOTALS,
  sealedBarrierTotal,
  sealedLayer,
  sealedWaterEdge,
  terrainDrift,
} from "./terrace664Terrain";
import { MATERIAL_BARRIER, TERRACE_LAYERS, TERRACE_TOTAL_BARRIER } from "./terrace664Spec";
import type { TerraceSlot } from "./terrace664Grid";

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));

describe("核定 664 地形", () => {
  it("keeps the sealed file byte-identical to the pinned hash", () => {
    const bytes = readFileSync(here("./terrain-664-v1.json"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(SEALED_TERRAIN_SHA256);
    expect(readFileSync(here("./terrain-664-v1.sha256"), "utf8").trim()).toBe(SEALED_TERRAIN_SHA256);
  });

  it("holds twelve layers and 664 tiles", () => {
    expect(SEALED_TOTALS.layers).toBe(12);
    expect(SEALED_TOTALS.slots).toBe(664);
    expect(SEALED_LAYERS.map((layer) => layer.layer)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("matches the approved per-layer tile counts, materials and 靈障 totals", () => {
    for (const spec of TERRACE_LAYERS) {
      const layer = sealedLayer(spec.layer);
      const counts = { soil: 0, root: 0, rock: 0 };
      for (const cell of layer.slots) counts[cell.material] += 1;
      expect(layer.slots).toHaveLength(spec.slots);
      expect(counts).toEqual({ soil: spec.soil, root: spec.root, rock: spec.rock });
      expect(sealedBarrierTotal(spec.layer)).toBe(spec.barrier);
      expect(layer.cols * layer.rows).toBeGreaterThanOrEqual(spec.slots);
      for (const cell of layer.slots) expect(cell.barrier).toBe(MATERIAL_BARRIER[cell.material]);
    }
    expect(SEALED_TOTALS.barrier).toBe(TERRACE_TOTAL_BARRIER);
  });

  it("puts the water edge on the first row of every layer", () => {
    for (const spec of TERRACE_LAYERS) {
      const layer = sealedLayer(spec.layer);
      const edge = sealedWaterEdge(spec.layer);
      expect(edge).toEqual(layer.slots.filter((cell) => cell.row === 0).map((cell) => cell.slot));
      expect(edge).toHaveLength(layer.cols);
    }
  });

  it("accepts the sealed layout and reports drift when the server moves a tile", () => {
    const layer = sealedLayer(2);
    const asServerState = (cells: readonly TerraceSlot[]) => cells.map((cell) => ({ ...cell, cleared: false }));
    expect(terrainDrift(2, asServerState(layer.slots))).toEqual([]);

    const swapped: TerraceSlot[] = layer.slots.map((cell, index) =>
      index === 0 ? { ...cell, material: cell.material === "soil" ? "root" : "soil" } : cell,
    );
    expect(terrainDrift(2, swapped)[0]).toContain("材質");

    const moved: TerraceSlot[] = layer.slots.map((cell, index) => (index === 1 ? { ...cell, col: cell.col + 1 } : cell));
    expect(terrainDrift(2, moved)[0]).toContain("位置");

    expect(terrainDrift(2, layer.slots.slice(1))[0]).toContain("格數");
    expect(terrainDrift(2, [...layer.slots, { ...layer.slots[0], slot: 999 }]).join("；")).toContain("多出格位");
  });
});
