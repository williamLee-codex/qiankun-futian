import { describe, expect, it } from "vitest";
import { planExistingLinlangDisplay, reconcileLinlangMutationPlan } from "./farm-v2-linlang-display-wiring";
import type { LinlangState } from "./farm-v2-linlang-display";
import { planWorkshopMutation, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

function warehouse(mode?: LinlangState["decorMode"]): WorkshopWarehouse {
  const state: LinlangState = {
    pots: ([1, 2, 3, 4, 5, 6] as const).map(species => ({
      id: "p" + species, species, grade: "神" as const, displayed: true, acquiredAt: 1,
    })),
    decor: [{ id: "ordinary", catalogId: "DF050", slot: null, acquiredAt: 2 }],
    limitedDecor: [{ id: "limited", name: "limited", source: "peak", acquiredAt: 3 }],
    limitedDecorDisplayId: "limited",
    potGallery: {},
    decorGallery: { DF050: 2 },
    materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
    ...(mode ? { decorMode: mode } : {}),
  };
  return { crops: {}, workshop: state } as WorkshopWarehouse;
}

describe("Linlang display inside the existing workshop transaction", () => {
  it("fails closed on new modes and preserves the previous place path without the exact switch", () => {
    const original = warehouse();
    for (const flag of [undefined, "0", "true", 1, " 1 "]) {
      expect(() => planExistingLinlangDisplay(original, { kind: "setDecorMode", mode: "auto" }, "id", 10, flag))
        .toThrow("FARM_COLLECTION_DISPLAY_DISABLED");
      expect(planExistingLinlangDisplay(original, { kind: "placeDecor", decorId: "ordinary", slot: 1 }, "id", 10, flag))
        .toBeUndefined();
    }
  });
  it("applies auto, manual and removal to owned ordinary items without charging or moving limited items", () => {
    const original = warehouse();
    const auto = planExistingLinlangDisplay(original, { kind: "setDecorMode", mode: "auto" }, "id", 10, "1")!;
    expect(auto.state.decor[0].slot).toBe(1);
    expect(auto).toMatchObject({ cost: 0, reward: 0, referenceId: "" });
    const manual = planExistingLinlangDisplay(auto.warehouse, { kind: "placeDecor", decorId: "ordinary", slot: 4 }, "id", 11, "1")!;
    expect(manual.state.decor[0].slot).toBe(4);
    const removed = planExistingLinlangDisplay(manual.warehouse, { kind: "placeDecor", decorId: "ordinary", slot: null }, "id", 12, "1")!;
    expect(removed.state.decor[0].slot).toBeNull();
    expect(removed.state.limitedDecorDisplayId).toBe("limited");
    expect(removed.state.decorGallery).toEqual(original.workshop!.decorGallery);
    expect(original.workshop!.decor[0].slot).toBeNull();
  });
  it("preserves virtual placement off, and refuses foreign IDs, invalid modes and ordinary slot six", () => {
    const original = warehouse("auto");
    expect(() => planExistingLinlangDisplay(original, { kind: "placeDecor", decorId: "foreign", slot: 2 }, "id", 10, "1")).toThrow("DECOR_NOT_OWNED");
    expect(() => planExistingLinlangDisplay(original, { kind: "placeDecor", decorId: "ordinary", slot: 6 }, "id", 10, "1")).toThrow("INVALID_DECOR_SLOT");
    expect(() => planExistingLinlangDisplay(original, { kind: "setDecorMode", mode: "invalid" } as never, "id", 10, "1")).toThrow("INVALID_WORKSHOP_COMMAND");
    expect(planExistingLinlangDisplay(original, { kind: "selectLimitedDecor", decorId: "limited" }, "id", 10, "1")).toBeUndefined();
  });
  it("only reconciles explicit persisted modes after regular purchases/pot writes and preserves the wallet quote", () => {
    const old = warehouse();
    const before = warehouse("auto");
    const buy = { kind: "buyDecor", catalogId: "DF001" } as const;
    const legacy = planWorkshopMutation(old, buy, "purchase", 10);
    expect(reconcileLinlangMutationPlan(legacy, buy, "1")).toBe(legacy);
    const plan = planWorkshopMutation(before, buy, "purchase", 10);
    expect(reconcileLinlangMutationPlan(plan, buy, "0")).toBe(plan);
    const next = reconcileLinlangMutationPlan(plan, buy, "1");
    expect(next.cost).toBe(plan.cost);
    expect(next.reward).toBe(plan.reward);
    expect(next.referenceId).toBe(plan.referenceId);
    expect(next.state.decor.map(x=>x.slot)).toEqual([1,2]);
    expect(plan.state.decor.map(x=>x.slot)).toEqual([null,null]);
    const withoutPots = { ...next.warehouse, workshop: { ...next.warehouse.workshop!, pots: [] } };
    const cleared = reconcileLinlangMutationPlan({ ...next, warehouse: withoutPots }, { kind: "removePot", species: 1 }, "1");
    expect(cleared.state.decor.map(x=>x.slot)).toEqual([null,null]);
    expect(cleared.state.limitedDecorDisplayId).toBe("limited");
  });
});
