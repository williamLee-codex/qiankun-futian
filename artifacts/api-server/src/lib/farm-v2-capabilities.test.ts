import { describe, expect, it } from "vitest";
import { readFarmV2Capabilities } from "./farm-v2-capabilities";

describe("Farm V2 server capability authority", () => {
  it("reports every flag as off when nothing is set", () => {
    expect(readFarmV2Capabilities({}).linlang).toEqual({
      commerce: false, display: false, growth: false, sale: false, purchase: false,
    });
  });

  it("treats only the literal deployment value as enabled", () => {
    const caps = readFarmV2Capabilities({
      FARM_V2_LINLANG_DISPLAY_ENABLED: "1",
      FARM_V2_LINLANG_GROWTH_BONUS_ENABLED: "true",
      FARM_V2_LINLANG_SALE_BONUS_ENABLED: "0",
      FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED: "1",
      FARM_V2_LINLANG_COMMERCE_ENABLED: "",
    });
    expect(caps.linlang).toEqual({
      commerce: false, display: true, growth: false, sale: false, purchase: true,
    });
  });
});
