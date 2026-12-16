import { describe, expect, it } from "vitest";
import {
  TERRACE_FRUIT_CATALOG, TERRACE_FRUIT_SKUS, TERRACE_TREASURE_PIECES,
  TERRACE_TREASURE_SLOTS, terraceFruitSku,
} from "./terraceFruitCatalog";

describe("approved 仙果寶閣 catalogue", () => {
  it("keeps the 24 approved rows and their order", () => {
    expect(TERRACE_FRUIT_CATALOG).toHaveLength(24);
    expect(TERRACE_FRUIT_CATALOG.map(x => x.ordinal)).toEqual([...Array(24)].map((_, i) => i + 1));
    expect(new Set(TERRACE_FRUIT_SKUS).size).toBe(24);
  });

  it("prices the first, middle and last approved rows exactly", () => {
    expect(terraceFruitSku("spirit-beast-food")).toMatchObject({ zhu: 5, bodhi: 0, creation: 0, stockPeriod: "week", stockCap: 14 });
    expect(terraceFruitSku("chaos-crystal")).toMatchObject({ zhu: 0, bodhi: 0, creation: 10, stockPeriod: "month", stockCap: 5 });
    expect(terraceFruitSku("dao-wheel")).toMatchObject({ grade: "道藏", zhu: 4750, bodhi: 2380, creation: 790, stockPeriod: "lifetime", stockCap: 1, piece: "06" });
  });

  it("exposes the six lifetime treasure pieces and the three display slots", () => {
    expect(TERRACE_TREASURE_PIECES).toEqual(["01", "02", "03", "04", "05", "06"]);
    expect(TERRACE_TREASURE_SLOTS).toBe(3);
    expect(TERRACE_FRUIT_CATALOG.filter(x => x.piece !== null).every(x => x.stockPeriod === "lifetime" && x.stockCap === 1)).toBe(true);
  });
});
