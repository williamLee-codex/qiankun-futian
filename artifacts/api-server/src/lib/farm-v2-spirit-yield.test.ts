import { afterEach, describe, expect, it, vi } from "vitest";
import { verifiedFarmSpiritYieldPercent } from "./farm-v2-spirit-yield";
import { readFarmerSpiritAt } from "./farm-v2-farmer-spirit-history";

const cutover = 1_796_955_600_000;
const dog = { owned: ["尋星犬"], activePetId: "尋星犬", activeUntil: cutover + 60_000 };
afterEach(() => vi.unstubAllEnvs());

describe("fixed spirit bonus activation is shared across live and offline harvest", () => {
  it.each(["", "not-configured", String(cutover + 1)])("does not apply before a valid cutover (%s)", async (at) => {
    vi.stubEnv("FARM_V2_SPIRIT_YIELD_ENABLED", "1");
    vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_ENABLED", "1");
    vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_FROM_MS", at);
    const execute = vi.fn().mockResolvedValue({ rows: [{ available: false }] });
    const timeline = await readFarmerSpiritAt({ execute } as never, "synthetic-owner", cutover - 1000, cutover);
    expect(timeline).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(verifiedFarmSpiritYieldPercent(dog, 0, 1, cutover)).toBeUndefined();
  });

  it("applies exactly at cutover, but only to verified active spirits on fields one through five", () => {
    vi.stubEnv("FARM_V2_SPIRIT_YIELD_ENABLED", "1");
    vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_ENABLED", "1");
    vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_FROM_MS", String(cutover));
    const qilin = { ...dog, activePetId: "乾坤麒麟", owned: ["乾坤麒麟"] };
    expect(verifiedFarmSpiritYieldPercent(dog, 0, 1, cutover)).toBe(10);
    expect(verifiedFarmSpiritYieldPercent(qilin, 799, 5, cutover)).toBe(15);
    expect(verifiedFarmSpiritYieldPercent(qilin, 798, 5, cutover)).toBe(0);
    expect(verifiedFarmSpiritYieldPercent(qilin, 799, 6, cutover)).toBe(0);
    expect(verifiedFarmSpiritYieldPercent(dog, 0, 1, dog.activeUntil)).toBe(0);
  });
});
