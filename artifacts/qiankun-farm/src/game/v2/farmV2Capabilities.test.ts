import { describe, expect, it } from "vitest";
import {
  CLOSED_FARM_V2_CAPABILITIES, parseFarmV2Capabilities, readFarmV2Capabilities,
} from "./farmV2Capabilities";

const json = (body: unknown, ok = true) =>
  ({ ok, json: async () => body }) as unknown as Response;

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
      terrace: { fruitShop: false, treasureDisplay: false, grid664: false, grid664Writes: false },
      harvest: { manual0051: true, quick0051: false },
    });
  });

  it("keeps a read-only candidate and older grid responses from enabling writes", () => {
    for (const given of [{grid664: true}, {grid664: true, grid664Writes: "true"}, {grid664Writes: true}]) {
      expect(parseFarmV2Capabilities({linlang: {}, terrace: given}).terrace.grid664Writes).toBe(false);
    }
    expect(parseFarmV2Capabilities({linlang: {}, terrace: {grid664: true, grid664Writes: true}}).terrace.grid664Writes).toBe(true);
  });

  it("asks the authoritative endpoint with the launch token", async () => {
    const calls: string[] = [];
    const result = await readFarmV2Capabilities({
      baseUrl: "https://farm.test/api/",
      launchToken: "launch",
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return json({ linlang: { commerce: true, display: true, growth: true, sale: true, purchase: false } });
      }) as unknown as typeof fetch,
    });
    expect(calls).toEqual(["https://farm.test/api/farm/v2/capabilities"]);
    expect(result.linlang).toEqual({ commerce: true, display: true, growth: true, sale: true, purchase: false });
    expect(result.friends).toEqual({ oneClick: false, batch: false });
    expect(result.talisman).toBe(false);
  });

  it("closes new features when the endpoint fails", async () => {
    const closed = await readFarmV2Capabilities({
      baseUrl: "https://farm.test/api", launchToken: "launch",
      fetchImpl: (async () => json({}, false)) as unknown as typeof fetch,
    });
    expect(closed).toEqual(CLOSED_FARM_V2_CAPABILITIES);
    const thrown = await readFarmV2Capabilities({
      baseUrl: "https://farm.test/api", launchToken: "launch",
      fetchImpl: (async () => { throw new Error("offline"); }) as unknown as typeof fetch,
    });
    expect(thrown).toEqual(CLOSED_FARM_V2_CAPABILITIES);
  });

  it("normalises a base url without a trailing slash", async () => {
    const calls: string[] = [];
    await readFarmV2Capabilities({
      baseUrl: "https://farm.test/api", launchToken: "launch",
      fetchImpl: (async (url: string) => { calls.push(url); return json({ linlang: {} }); }) as unknown as typeof fetch,
    });
    expect(calls).toEqual(["https://farm.test/api/farm/v2/capabilities"]);
  });
});
