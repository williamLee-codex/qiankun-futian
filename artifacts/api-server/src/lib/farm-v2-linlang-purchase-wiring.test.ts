import { expect, it } from "vitest";
import { planExpandedLinlangPurchase } from "./farm-v2-linlang-purchase-wiring";
import { RELEASED_DECOR } from "../../../qiankun-farm/src/game/v2/decorCatalog";
import { workshopState, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

function warehouse(receipts = 8): WorkshopWarehouse {
  const source = {} as WorkshopWarehouse;
  const workshop = structuredClone(workshopState(source));
  workshop.decorGallery = Object.fromEntries(Array.from({length: receipts}, (_, i) => [
    "DF" + String(i + 1).padStart(3, "0"), i + 1,
  ]));
  return { ...source, workshop };
}
const command = { kind: "buyDecor", catalogId: "DF019" } as const;
const plan = (source: WorkshopWarehouse, flag: unknown, atomic = true, id = "new-instance") =>
  planExpandedLinlangPurchase(source, command, id, 100, flag, atomic);
it("falls through to the unchanged legacy planner without the exact opt-in and for all old IDs", () => {
  expect(plan(warehouse(), undefined)).toBeUndefined();
  expect(plan(warehouse(), "true")).toBeUndefined();
  for (const item of RELEASED_DECOR) expect(planExpandedLinlangPurchase(
    warehouse(), {kind: "buyDecor", catalogId: item.id}, "new-instance", 100, "1", true,
  )).toBeUndefined();
});
it("requires a same-transaction coin wallet before creating an expanded purchase plan", () => {
  expect(() => plan(warehouse(), "1", false)).toThrow("FARM_LINLANG_ATOMIC_COINS_REQUIRED");
});
it("refuses locked series and second instances without changing the input", () => {
  const locked = warehouse(7), pristine = structuredClone(locked);
  expect(() => plan(locked, "1")).toThrow("LINLANG_SERIES_LOCKED");
  expect(locked).toEqual(pristine);
  const released = warehouse();
  const result = plan(released, "1")!;
  expect(result).toMatchObject({cost: 19888, reward: 30, requiredGrossCoins: 19888, referenceId: "DF019:1"});
  expect(result.state.decor).toHaveLength(1);
  expect(result.state.decorGallery.DF019).toBe(100);
  expect(released.workshop?.decor).toHaveLength(0);
  expect(() => plan(result.warehouse, "1", true, "another-instance")).toThrow("DECOR_ALREADY_OWNED");
});
