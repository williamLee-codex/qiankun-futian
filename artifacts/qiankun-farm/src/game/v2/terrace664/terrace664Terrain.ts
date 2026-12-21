/**
 * The sealed 664 terrain, as cut by the approved 天工仙境 candidate and now
 * served read-only from `GET farm/v2/terrace/fixed-grid`.
 *
 * The client never arranges materials: it reads this sealed layout, and checks
 * the server's authoritative slots against it before drawing the live layer.
 */
import { MATERIAL_BARRIER, TERRACE_LAYERS, type TerraceMaterial } from "./terrace664Spec";
import type { LayerGeometry, TerraceSlot } from "./terrace664Grid";
import terrain from "./terrain-664-v1.json";

export const SEALED_TERRAIN_VERSION: string = terrain.version;
/** Pinned in `terrain-664-v1.sha256`; a test re-hashes the file on every run. */
export const SEALED_TERRAIN_SHA256 = "7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a";

type SealedTile = { slot: number; kind: string; row: number; col: number; waterEdge: boolean };

const MATERIALS: ReadonlySet<string> = new Set<TerraceMaterial>(["soil", "root", "rock"]);

function geometry(layer: number, columns: number, rows: number, tiles: SealedTile[]): LayerGeometry {
  const slots: TerraceSlot[] = tiles.map(({ slot, row, col, kind }) => {
    if (!MATERIALS.has(kind)) throw new Error("UNKNOWN_TERRACE_MATERIAL");
    const material = kind as TerraceMaterial;
    return { slot, row, col, material, barrier: MATERIAL_BARRIER[material], cleared: false };
  });
  return { layer, cols: columns, rows, slots };
}

export const SEALED_LAYERS: readonly LayerGeometry[] = terrain.layers.map(({ layer, columns, rows, tiles }) =>
  geometry(layer, columns, rows, tiles as SealedTile[]),
);

export function sealedLayer(layer: number): LayerGeometry {
  const found = SEALED_LAYERS.find((entry) => entry.layer === layer);
  if (!found) throw new Error("UNKNOWN_TERRACE_LAYER");
  return found;
}

/** Row 0 touches the water and is the only strikeable start, per layer. */
export function sealedWaterEdge(layer: number): number[] {
  return sealedLayer(layer).slots.filter((cell) => cell.row === 0).map((cell) => cell.slot);
}

/**
 * Empty when the server's slots are exactly the sealed terrain for that layer.
 * Barriers and cleared flags are server state and are not compared here.
 */
export function terrainDrift(layer: number, slots: readonly TerraceSlot[]): string[] {
  const sealed = sealedLayer(layer);
  const drift: string[] = [];
  if (slots.length !== sealed.slots.length) {
    drift.push(`格數 ${slots.length} ≠ 核定 ${sealed.slots.length}`);
  }
  const bySlot = new Map(sealed.slots.map((cell) => [cell.slot, cell]));
  for (const cell of slots) {
    const expected = bySlot.get(cell.slot);
    if (!expected) {
      drift.push(`多出格位 ${cell.slot}`);
      continue;
    }
    if (cell.material !== expected.material) drift.push(`第 ${cell.slot} 格材質 ${cell.material} ≠ 核定 ${expected.material}`);
    if (cell.row !== expected.row || cell.col !== expected.col) {
      drift.push(`第 ${cell.slot} 格位置 ${cell.row},${cell.col} ≠ 核定 ${expected.row},${expected.col}`);
    }
  }
  return drift;
}

/** Layer barrier total the sealed layout must add up to. */
export function sealedBarrierTotal(layer: number): number {
  return sealedLayer(layer).slots.reduce((sum, cell) => sum + cell.barrier, 0);
}

export const SEALED_TOTALS = {
  layers: SEALED_LAYERS.length,
  slots: SEALED_LAYERS.reduce((sum, layer) => sum + layer.slots.length, 0),
  barrier: SEALED_LAYERS.reduce((sum, layer) => sum + sealedBarrierTotal(layer.layer), 0),
} as const;

export function specLayer(layer: number) {
  const found = TERRACE_LAYERS.find((entry) => entry.layer === layer);
  if (!found) throw new Error("UNKNOWN_TERRACE_LAYER");
  return found;
}
