import { describe, expect, it } from "vitest";
import {
  CLOSED_FARM_V2_CAPABILITIES, parseFarmV2Capabilities, readFarmV2Capabilities,
} from "./farmV2Capabilities";

describe("Farm V2 runtime capabilities", () => {
  it("keeps every surface closed for malformed or missing answers", () => {
    for (const value of [null, undefined, "on", 1, [], {}, { linlang: null }, { linlang: [] }, { linlang: {} }]) {
      expect(parseFarmV2Capabilities(value)).toEqual(CLOSED_FARM_V2_CAPABILITIES);
    }
  });

  it("accepts only literal true from the server", () => {
    expect(parseFarmV2Capabilities({
      linlang: { commerce: true, display: true, growth: "true", sale: 1, purchase: true },
      friends: { oneClick: true, batch: "1" },
      talisman: true,
      merit: false,
      harvest: { manual0051: true, quick0051: "1" },
    })).toEqual({
      linlang: { commerce: true, display: true, growth: false, sale: false, purchase: true },
      friends: { oneClick: true, batch: false },
      talisman: true,
      merit: false,
      terrace: { fruitShop: false, treasureDisplay: false },
      harvest: { manual0051: true, quick0051: false },
    });
  });

  it("reads and parses flags through the supplied session transport", async () => {
    const flags = await readFarmV2Capabilities(async () => ({
      linlang: { commerce: true, display: true, growth: true, sale: true, purchase: false },
    }));
    expect(flags.linlang).toEqual({ commerce: true, display: true, growth: true, sale: true, purchase: false });
    expect(flags.friends).toEqual({ oneClick: false, batch: false });
  });
  it("closes new features when the session transport is missing, fails or returns malformed data", async () => {
    expect(await readFarmV2Capabilities()).toBe(CLOSED_FARM_V2_CAPABILITIES);
    expect(await readFarmV2Capabilities(async () => { throw new Error("offline"); })).toBe(CLOSED_FARM_V2_CAPABILITIES);
    expect(await readFarmV2Capabilities(async () => ({}))).toBe(CLOSED_FARM_V2_CAPABILITIES);
  });
});
