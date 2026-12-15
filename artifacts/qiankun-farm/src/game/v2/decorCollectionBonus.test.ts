import { describe, expect, it } from "vitest";
import { DECOR_CATALOG } from "./decorCatalog";
import {
  decorCollectionBonuses,
  decorCollectionBonusPercent,
  decorCollectionCount,
  decorCollectionScore,
  decorCollectionScoreForPrice,
} from "./decorCollectionBonus";

const first = (count: number): Record<string, number> =>
  Object.fromEntries(DECOR_CATALOG.slice(0, count).map((x, index) => [x.id, index + 1]));

describe("琳琅藏典永久收藏能力", () => {
  it("only counts distinct general furnishings from authoritative first-purchase history", () => {
    expect(decorCollectionCount(undefined)).toBe(0);
    expect(decorCollectionCount({ ...first(3), "GD01": 3, "PEAK01": 4, "DF999": 5 })).toBe(3);
    expect(decorCollectionBonuses(first(3))).toEqual({
      collected: 3, total: 50, growthSpeedPercent: 1,
      harvestYieldPercent: 1, coinRewardPercent: 1,
    });
  });
  it("adds 1% to each of three benefits per three different items, without a cap", () => {
    expect(decorCollectionBonusPercent(first(2))).toBe(0);
    expect(decorCollectionBonusPercent(first(30))).toBe(10);
    expect(decorCollectionBonusPercent(first(42))).toBe(14);
    expect(decorCollectionBonusPercent(first(50))).toBe(16);
  });
  it("scores only the first acquisition and uses marginal bands with one rounding", () => {
    expect(decorCollectionScoreForPrice(88)).toBe(9);
    expect(decorCollectionScoreForPrice(1000)).toBe(100);
    expect(decorCollectionScoreForPrice(2000)).toBe(190);
    expect(decorCollectionScoreForPrice(5000)).toBe(430);
    expect(() => decorCollectionScoreForPrice(-1)).toThrow("INVALID_DECOR_PRICE");
    expect(decorCollectionScore({ DF001: 100, DF002: 200, GD01: 300 }))
      .toBe(decorCollectionScoreForPrice(88) + decorCollectionScoreForPrice(188));
  });
});
