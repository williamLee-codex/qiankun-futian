import { TERRACE_LAYERS, type TerraceMaterial } from "./terrace664Spec";

/** One cell's server-owned state; the client never arranges materials itself. */
export type TerraceSlot = {
  slot: number;
  row: number;
  col: number;
  material: TerraceMaterial;
  barrier: number;
  cleared: boolean;
};

export type LayerGeometry = {
  layer: number;
  cols: number;
  rows: number;
  slots: readonly TerraceSlot[];
};

/**
 * The logical grid keeps the approved horizontal candidate line: the column
 * count is `min(slots, ceil(sqrt(3 * slots)))`, so layer 12 lands on 19×7.
 * Materials and their order come from the sealed server layout, never from here.
 */
export function layerColumns(slots: number): number {
  return Math.min(slots, Math.ceil(Math.sqrt(3 * slots)));
}

export function buildLayer(layer: number, barrier: Readonly<Record<number, number>> = {}): LayerGeometry {
  const spec = TERRACE_LAYERS.find((entry) => entry.layer === layer);
  if (!spec) throw new Error("UNKNOWN_TERRACE_LAYER");
  const cols = layerColumns(spec.slots);
  const rows = Math.ceil(spec.slots / cols);
  const slots: TerraceSlot[] = Array.from({ length: spec.slots }, (_, slot) => ({
    slot,
    row: Math.floor(slot / cols),
    col: slot % cols,
    material: materialAt(spec.layer, slot),
    barrier: barrier[slot] ?? 0,
    cleared: (barrier[slot] ?? 0) <= 0,
  }));
  return { layer, cols, rows, slots };
}

/** Counts only: the approved mix per layer, filled in slot order for previews. */
function materialAt(layer: number, slot: number): TerraceMaterial {
  const spec = TERRACE_LAYERS.find((entry) => entry.layer === layer)!;
  if (slot < spec.soil) return "soil";
  if (slot < spec.soil + spec.root) return "root";
  return "rock";
}

export function slotIndex(geometry: LayerGeometry, row: number, col: number): number | null {
  if (row < 0 || row >= geometry.rows || col < 0 || col >= geometry.cols) return null;
  const slot = row * geometry.cols + col;
  return slot < geometry.slots.length ? slot : null;
}

export function neighbours(geometry: LayerGeometry, slot: number): number[] {
  const cell = geometry.slots[slot];
  if (!cell) return [];
  return [
    slotIndex(geometry, cell.row - 1, cell.col),
    slotIndex(geometry, cell.row, cell.col - 1),
    slotIndex(geometry, cell.row, cell.col + 1),
    slotIndex(geometry, cell.row + 1, cell.col),
  ].filter((value): value is number => value !== null);
}

/**
 * The water edge is the first row. A cell is strikeable once it touches the
 * water or a cleared cell, which is the approved four-way rule.
 */
export function strikeable(geometry: LayerGeometry, slot: number): boolean {
  const cell = geometry.slots[slot];
  if (!cell || cell.cleared) return false;
  if (cell.row === 0) return true;
  return neighbours(geometry, slot).some((index) => geometry.slots[index].cleared);
}

export function strikeableSlots(geometry: LayerGeometry): number[] {
  return geometry.slots.filter((cell) => strikeable(geometry, cell.slot)).map((cell) => cell.slot);
}

export function waterEdge(geometry: LayerGeometry): number[] {
  return geometry.slots.filter((cell) => cell.row === 0).map((cell) => cell.slot);
}

export function remainingBarrier(geometry: LayerGeometry): number {
  return geometry.slots.reduce((sum, cell) => sum + Math.max(0, cell.barrier), 0);
}

export function layerCleared(geometry: LayerGeometry): boolean {
  return remainingBarrier(geometry) === 0;
}

/**
 * The phone shows the same slots transposed: 19×7 becomes 7×19 without moving
 * any slot to a different logical row or column.
 */
export function mobileTranspose(geometry: LayerGeometry): { cols: number; rows: number; order: number[] } {
  return {
    cols: geometry.rows,
    rows: geometry.cols,
    order: geometry.slots
      .slice()
      .sort((a, b) => (a.col - b.col) || (a.row - b.row))
      .map((cell) => cell.slot),
  };
}
