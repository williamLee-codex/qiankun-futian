import { describe, expect, it } from "vitest";
import { planExpandedLinlangPurchase } from "./farm-v2-linlang-purchase-wiring";
import { planExistingLinlangDisplay } from "./farm-v2-linlang-display-wiring";
import { stampSownLinlangYield, executeLinlangSowTransaction } from "./farm-v2-linlang-growth";
import { quoteLinlangCropSale } from "./farm-v2-linlang-sale";
import { executeOwnerHarvest0051 } from "../../../qiankun-farm/src/game/v2/ownerHarvest0051";
import { LINLANG_SERIES_ITEMS } from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { createMissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { readLinlangYieldCarry, type LinlangYieldWarehouse } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
import { formationBonuses } from "../../../qiankun-farm/src/game/v2/formationEffects";
import { planWorkshopMutation, workshopPublicState, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

const now = Date.UTC(2026, 11, 16);
const enteredAt = now - 30 * 24 * 60 * 60 * 1000;
const identity = () => formationBonuses(createEmptyFarmWarehouse() as never, now);

function buy(warehouse: WorkshopWarehouse, catalogId: string, index: number) {
  // The first 18 approved items stay on the released workshop path; the rest
  // only open through the expanded Linlang purchase plan.
  const plan = planExpandedLinlangPurchase(
    warehouse, { kind: "buyDecor", catalogId }, `asset-${index}`, now, "1", true,
  ) ?? (() => {
    const next = planWorkshopMutation(warehouse, { kind: "buyDecor", catalogId }, `asset-${index}`, now);
    const nextWarehouse = next.warehouse as unknown as WorkshopWarehouse;
    return { warehouse: nextWarehouse, cost: 0, ...workshopPublicState(nextWarehouse) };
  })();
  if (!plan?.warehouse) throw new Error(`purchase refused for ${catalogId}`);
  return plan;
}

describe("Linlang commerce flow", () => {
  it("buys through the series unlocks, displays, harvests with the bonus and sells at the bonus", () => {
    // An established player: displayed pots supply the Lingyun that opens slots.
    const empty = createEmptyFarmWarehouse() as unknown as WorkshopWarehouse;
    let warehouse: WorkshopWarehouse = {
      ...empty,
      workshop: {
        ...empty.workshop,
        decor: [],
        decorGallery: {},
        decorMode: "none",
        pots: ([1, 2, 3, 4, 5, 6] as const).map(species => ({
          id: `pot-${species}`, species, grade: "神", displayed: true, acquiredAt: 1,
        })),
      },
    } as unknown as WorkshopWarehouse;
    let spent = 0;
    let index = 0;
    // Series 2..5 unlock at 8 collected items of the previous series.
    for (const series of [1, 2, 3, 4]) {
      for (const item of LINLANG_SERIES_ITEMS.filter(x => x.series === series).slice(0, 8)) {
        const plan = buy(warehouse, item.id, ++index);
        warehouse = plan.warehouse;
        spent += plan.cost;
      }
    }
    expect(Object.keys(warehouse.workshop!.decorGallery ?? {}).length).toBe(32);
    expect(spent).toBeGreaterThan(0);

    const prize = LINLANG_SERIES_ITEMS.filter(x => x.series === 5 && x.grade === "神品")[0];
    const purchase = buy(warehouse, prize.id, ++index);
    warehouse = purchase.warehouse;
    const decorId = warehouse.workshop!.decor.find(d => d.catalogId === prize.id)!.id;
    expect(purchase.cost).toBe(prize.price);

    const placed = planExistingLinlangDisplay(warehouse, { kind: "placeDecor", decorId, slot: 1 }, "decor", now, "1")!;
    warehouse = placed.warehouse;
    warehouse = planExistingLinlangDisplay(warehouse, { kind: "setDecorMode", mode: "manual" }, "decor", now, "1")!.warehouse;

    warehouse.seeds[1] = 20;
    const state = { land: createInitialLandEntities()[0], warehouse, missions: createMissionState(now) };
    const sown = executeLinlangSowTransaction({ state, now, display: "1", growth: "1" });
    const stamped = stampSownLinlangYield({ warehouse: sown.warehouse, land: sown.land, display: "1" }) as WorkshopWarehouse;
    expect((stamped as LinlangYieldWarehouse).linlangYieldV1?.batchByLand?.[1]?.halfPercentUnits).toBe(8);

    const harvest = executeOwnerHarvest0051({
      state: { land: sown.land, warehouse: stamped, missions: sown.missions },
      firstFarmEnteredAt: enteredAt, now: sown.land.maturesAt!,
    });
    expect(harvest.creditedQuantity).toBe(20);
    expect(readLinlangYieldCarry(harvest.warehouse as LinlangYieldWarehouse, 1)).toEqual({ hundredths: 80, halfHundredth: 0 });

    const sale = quoteLinlangCropSale({
      warehouse: harvest.warehouse as WorkshopWarehouse,
      currency: "coins", base: 100, formation: identity(), display: "1", sale: "1",
    });
    expect(sale).toBe(104);
    expect(quoteLinlangCropSale({
      warehouse: harvest.warehouse as WorkshopWarehouse,
      currency: "coins", base: 100, formation: identity(), display: "0", sale: "1",
    })).toBe(100);
  });
});
