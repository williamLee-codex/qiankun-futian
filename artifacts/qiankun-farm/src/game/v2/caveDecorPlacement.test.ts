import { expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";
import { caveDecorChoices, caveDecorLabel } from "./caveDecorPlacement";

function fixture(): WorkshopWarehouse {
  const w: WorkshopWarehouse = createEmptyFarmWarehouse();
  w.workshop = { ...workshopState(w), decor: [
    {id:"legacy",catalogId:"DF012",slot:6,acquiredAt:1},
    {id:"owned",catalogId:"DF001",slot:null,acquiredAt:2},
    {id:"here",catalogId:"DF002",slot:1,acquiredAt:3},
    {id:"wrong",catalogId:"DF010",slot:null,acquiredAt:4},
  ], limitedDecor: [{id:"limited-1",name:"乾坤豐穰鼎",source:"peak",acquiredAt:5}] };
  return w;
}
it("lists only compatible owned articles, not the item already on the pedestal", () => {
  expect(caveDecorChoices(fixture(), 1).map(x => x.command)).toEqual([{kind:"placeDecor",decorId:"owned",slot:1}]);
  expect(caveDecorChoices(fixture(), 0)).toEqual([]);
});
it("reserves sixth position for owned rewards, preserves the legacy label until a real change", () => {
  const w=fixture();
  expect(caveDecorLabel(w, 6)).toBe("桃花靈木");
  expect(caveDecorChoices(w,6).map(x=>x.command)).toEqual([{kind:"selectLimitedDecor",decorId:"limited-1"}]);
  w.workshop!.limitedDecorDisplayId="limited-1";
  expect(caveDecorLabel(w,6)).toBe("乾坤豐穰鼎");
  expect(caveDecorChoices(w,6)).toEqual([]);
});
it("fails closed for malformed rewards, duplicate ids and records without a valid source", () => {
  const w=fixture();
  w.workshop!.limitedDecor!.push(
    {id:"limited-1",name:"重複",source:"peak",acquiredAt:6},
    {id:"bad",name:"未驗證",source:"",acquiredAt:6},
  );
  expect(caveDecorChoices(w,6)).toEqual([]);
});
