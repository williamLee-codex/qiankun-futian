import { describe, expect, it } from "vitest";
import { displayPiecesAt, planDisplayEdit, treasureSnapshot } from "./farm-v2-terrace-treasure-display";

const at = 1000;

describe("仙緣珍藏 display", () => {
  it("keeps three slots and lets the latest effective edit win", () => {
    const edits = [
      { editId: 1, slot: 1, piece: "01", effectiveAt: at - 10 },
      { editId: 2, slot: 2, piece: "02", effectiveAt: at - 5 },
      { editId: 3, slot: 1, piece: "03", effectiveAt: at - 1 },
      { editId: 4, slot: 3, piece: "04", effectiveAt: at + 10 },
    ];
    expect(displayPiecesAt(edits, at)).toEqual(["03", "02", null]);
    expect(displayPiecesAt(edits, at + 20)).toEqual(["03", "02", "04"]);
  });

  it("shows only owned pieces and never the same piece twice", () => {
    const owned = ["01", "02"];
    expect(planDisplayEdit({ owned, edits: [], slot: 1, piece: "01", at }).after).toEqual(["01", null, null]);
    expect(() => planDisplayEdit({ owned, edits: [], slot: 1, piece: "03", at })).toThrow("FARM_TREASURE_NOT_OWNED");
    const edits = [{ editId: 1, slot: 1, piece: "01", effectiveAt: at - 1 }];
    expect(() => planDisplayEdit({ owned, edits, slot: 2, piece: "01", at })).toThrow("FARM_TREASURE_PIECE_IN_USE");
    expect(planDisplayEdit({ owned, edits, slot: 1, piece: null, at }).after).toEqual([null, null, null]);
  });

  it("refuses a slot outside one to three and an unknown piece", () => {
    expect(() => planDisplayEdit({ owned: [], edits: [], slot: 0, piece: null, at })).toThrow("FARM_TREASURE_SLOT_INVALID");
    expect(() => planDisplayEdit({ owned: [], edits: [], slot: 4, piece: null, at })).toThrow("FARM_TREASURE_SLOT_INVALID");
    expect(() => planDisplayEdit({ owned: ["07"], edits: [], slot: 1, piece: null, at })).toThrow("FARM_TREASURE_PIECE_UNKNOWN");
  });

  it("reports the snapshot with the approved piece set", () => {
    const snapshot = treasureSnapshot({ owned: ["02", "01"], edits: [], at });
    expect(snapshot).toEqual({ status: "ok", slots: [null, null, null], owned: ["01", "02"], pieces: ["01", "02", "03", "04", "05", "06"] });
  });
});
