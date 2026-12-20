import { describe, expect, it } from "vitest";
import { readFarmV2Capabilities } from "./farm-v2-capabilities";

describe("Farm V2 server capability authority", () => {
  it("reports every flag as off when nothing is set", () => {
    expect(readFarmV2Capabilities({})).toEqual({
      linlang: { commerce: false, display: false, growth: false, sale: false, purchase: false },
      friends: { oneClick: false, batch: false },
      talisman: false,
      merit: false,
      meritDonation: false,
      terrace: { fruitShop: false, treasureDisplay: false, grid664: false },
      harvest: { manual0051: false, quick0051: false },
    });
  });

  it("exposes donation only when both merit deployment gates are open", () => {
    expect(readFarmV2Capabilities({ FARM_V2_MERIT_ENABLED: "1" }).meritDonation).toBe(false);
    expect(readFarmV2Capabilities({ FARM_V2_MERIT_DONATION_ENABLED: "1" }).meritDonation).toBe(false);
    expect(readFarmV2Capabilities({ FARM_V2_MERIT_ENABLED: "1", FARM_V2_MERIT_DONATION_ENABLED: "1" }).meritDonation).toBe(true);
  });

  it("treats only the literal deployment value as enabled", () => {
    const caps = readFarmV2Capabilities({
      FARM_V2_LINLANG_DISPLAY_ENABLED: "1",
      FARM_V2_LINLANG_GROWTH_BONUS_ENABLED: "true",
      FARM_V2_LINLANG_SALE_BONUS_ENABLED: "0",
      FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED: "1",
      FARM_V2_LINLANG_COMMERCE_ENABLED: "",
      FARM_V2_ONE_CLICK_FRIEND_PROOF: "1",
      FARM_V2_FRIEND_SOCIAL_PROOF: "yes",
      FARM_V2_TALISMAN_ENABLED: "1",
      FARM_V2_MANUAL_HARVEST_0051: "1",
      FARM_V2_QUICK_HARVEST_0051: "0",
    });
    expect(caps.linlang).toEqual({
      commerce: false, display: true, growth: false, sale: false, purchase: true,
    });
    expect(caps.friends).toEqual({ oneClick: true, batch: false });
    expect(caps.talisman).toBe(true);
    expect(caps.harvest).toEqual({ manual0051: true, quick0051: false });
  });
});
