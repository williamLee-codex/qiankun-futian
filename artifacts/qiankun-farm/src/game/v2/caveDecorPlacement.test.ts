import { expect, it } from "vitest";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";
import { treasureBagSlots } from "./treasureBagInventory";
import { caveDecorAcquisition, caveDecorChoices, caveDecorLabel } from "./caveDecorPlacement";

function fixture(): WorkshopWarehouse {
  const w: WorkshopWarehouse = createEmptyFarmWarehouse();
  w.workshop = { ...workshopState(w), decor: [
    {id:"legacy",catalogId:"DF012",slot:6,acquiredAt:1},
    {id:"owned",catalogId:"DF001",slot:null,acquiredAt:2},
    {id:"here",catalogId:"DF002",slot:1,acquiredAt:3},
    {id:"high",catalogId:"DF018",slot:null,acquiredAt:4},
  ], limitedDecor: [{id:"limited-1",name:"乾坤豐穰鼎",source:"peak",acquiredAt:5}] };
  return w;
}
it("includes known owned DF018 in slot 1 and excludes the article already there", () => {
  expect(caveDecorChoices(fixture(), 1).map(x => x.command)).toEqual([
    {kind:"placeDecor",decorId:"legacy",slot:1},
    {kind:"placeDecor",decorId:"owned",slot:1},
    {kind:"placeDecor",decorId:"high",slot:1},
  ]);
  const high = treasureBagSlots(fixture(), "/").items.find(item => item.id === "decor-high");
  expect(high?.detail?.use).toBe("可放在任一已解鎖的一般陳設位（第 1～5 位）。");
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

it("reads the furnishing origin from the catalogue that owns each slot", () => {
  const w = fixture();
  expect(caveDecorAcquisition(w, 2)).toBe("琳琅閣陳設，可從已持有的陳設品中選取。");
  w.workshop!.decor.push({ id: "placed", catalogId: "DF001", slot: 2, acquiredAt: 9 });
  expect(caveDecorAcquisition(w, 2)).toBe("琳琅閣陳設，可於琳琅閣更換。");
  expect(caveDecorAcquisition(w, 6)).toBe("限定陳設位，僅能放置已獲得的限定陳設品（登峰成就或季榜獎勵）。");
  w.workshop!.limitedDecorDisplayId = "limited-1";
  expect(caveDecorAcquisition(w, 6)).toBe("登峰成就獎勵。");
  expect(caveDecorAcquisition(w, 0)).toBeUndefined();
  expect(caveDecorAcquisition(w, 7)).toBeUndefined();
});
