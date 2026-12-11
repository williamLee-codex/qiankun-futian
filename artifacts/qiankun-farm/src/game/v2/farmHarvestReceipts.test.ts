import { describe, expect, it } from "vitest";
import { collectFarmHarvestReceipts, formatFarmHarvestReceipt } from "./farmHarvestReceipts";

const simple = { landId: 1, creditedQuantity: 18, carryIn: 0, carryOut: 48, cropHundredths: 1848 };
describe("server-confirmed Farm harvest receipt", () => {
  it("explains the per-field amount and why a future harvest may count differently", () => {
    expect(formatFarmHarvestReceipt(collectFarmHarvestReceipts(simple, undefined)[0])).toEqual({
      title: "第 1 田入庫 18 株",
      detail: "留存 0.48 株，下次在同一田收成時併入。",
    });
  });
  it("accepts quick or instant batch settlements and verified farmer settlement without using inventory deltas", () => {
    const auto = { ...simple, landId: 2, creditedQuantity: 4, carryIn: 95, carryOut: 25 };
    const result = collectFarmHarvestReceipts([simple], [auto]);
    expect(result).toHaveLength(2);
    expect(formatFarmHarvestReceipt(result[1]).detail).toBe("已併入上次留存 0.95 株。留存 0.25 株，下次在同一田收成時併入。");
  });
  it("combines consecutive same-field receipts and rejects malformed or unrelated data", () => {
    const next = { ...simple, creditedQuantity: 4, carryIn: 48, carryOut: 0 };
    expect(collectFarmHarvestReceipts(simple, [next, { ...simple, landId: 7 }, { ...simple, carryOut: 100 }]))
      .toEqual([{ landId: 1, creditedQuantity: 22, carryIn: 0, carryOut: 0 }]);
    expect(collectFarmHarvestReceipts(undefined, null)).toEqual([]);
    expect(collectFarmHarvestReceipts([{ ...simple, creditedQuantity: 18.4 }], undefined)).toEqual([]);
  });
});
