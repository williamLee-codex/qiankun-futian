import { TERRACE_TREASURE_PIECES, TERRACE_TREASURE_SLOTS } from "../../../qiankun-farm/src/game/v2/terraceFruitCatalog";

export type TreasureEdit = Readonly<{
  editId: number;
  slot: number;
  piece: string | null;
  effectiveAt: number;
}>;

function slotOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > TERRACE_TREASURE_SLOTS)
    throw new Error("FARM_TREASURE_SLOT_INVALID");
  return value;
}

/** Latest effective edit wins per slot; future edits never change a past receipt. */
export function displayPiecesAt(edits: readonly TreasureEdit[], at: number): (string | null)[] {
  if (!Number.isFinite(at)) throw new Error("FARM_TREASURE_INVALID_TIME");
  const slots: (string | null)[] = Array.from({ length: TERRACE_TREASURE_SLOTS }, () => null);
  const ordered = [...edits]
    .filter(edit => edit.effectiveAt <= at)
    .sort((a, b) => a.effectiveAt - b.effectiveAt || a.editId - b.editId);
  for (const edit of ordered) slots[slotOf(edit.slot) - 1] = edit.piece;
  return slots;
}

/**
 * Three dedicated slots, one piece each. A piece may sit in only one slot and
 * only owned pieces can be shown, so display can never mint an item.
 */
export function planDisplayEdit(input: {
  owned: readonly string[];
  edits: readonly TreasureEdit[];
  slot: number;
  piece: string | null;
  at: number;
}) {
  const slot = slotOf(input.slot);
  const owned = new Set(input.owned);
  for (const piece of owned) {
    if (!TERRACE_TREASURE_PIECES.includes(piece)) throw new Error("FARM_TREASURE_PIECE_UNKNOWN");
  }
  if (input.piece !== null) {
    if (typeof input.piece !== "string" || !TERRACE_TREASURE_PIECES.includes(input.piece))
      throw new Error("FARM_TREASURE_PIECE_UNKNOWN");
    if (!owned.has(input.piece)) throw new Error("FARM_TREASURE_NOT_OWNED");
  }
  const before = displayPiecesAt(input.edits, input.at);
  if (input.piece !== null && before.some((current, index) => index + 1 !== slot && current === input.piece))
    throw new Error("FARM_TREASURE_PIECE_IN_USE");
  const after = [...before];
  after[slot - 1] = input.piece;
  return { slot, piece: input.piece, before, after };
}

export function treasureSnapshot(input: {
  owned: readonly string[];
  edits: readonly TreasureEdit[];
  at: number;
}) {
  return {
    status: "ok" as const,
    slots: displayPiecesAt(input.edits, input.at),
    owned: [...input.owned].sort(),
    pieces: [...TERRACE_TREASURE_PIECES],
  };
}
