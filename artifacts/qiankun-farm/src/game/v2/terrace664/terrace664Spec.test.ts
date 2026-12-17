import { describe, expect, it } from "vitest";
import {
  BOARD_THRESHOLDS,
  MATERIAL_BARRIER,
  RANK_BANDS,
  TALISMANS,
  TAP_QUOTA,
  TERRACE_BASE_FRUIT,
  TERRACE_EVENTS,
  TERRACE_LAYER_COUNT,
  TERRACE_LAYERS,
  TERRACE_TOTAL_BARRIER,
  TERRACE_TOTAL_SLOTS,
  eventTier,
  type TerraceMaterial,
} from "./terrace664Spec";

describe("approved 664 terrace spec", () => {
  it("keeps 12 layers, 664 slots and 142,860 靈障", () => {
    expect(TERRACE_LAYER_COUNT).toBe(12);
    expect(TERRACE_TOTAL_SLOTS).toBe(664);
    expect(TERRACE_TOTAL_BARRIER).toBe(142860);
  });

  it("derives every layer barrier from its approved material counts", () => {
    for (const layer of TERRACE_LAYERS) {
      const material = (["soil", "root", "rock"] as TerraceMaterial[]).reduce(
        (sum, key) => sum + layer[key] * MATERIAL_BARRIER[key],
        0,
      );
      expect(material).toBe(layer.barrier);
      expect(layer.slots).toBe(layer.soil + layer.root + layer.rock);
      expect(layer.addSoil + layer.addRoot + layer.addRock).toBeGreaterThanOrEqual(0);
    }
  });

  it("adds exactly the 91 / 81 / 48 approved cells", () => {
    const added = TERRACE_LAYERS.reduce(
      (sum, layer) => [sum[0] + layer.addSoil, sum[1] + layer.addRoot, sum[2] + layer.addRock],
      [0, 0, 0],
    );
    expect(added).toEqual([91, 81, 48]);
  });

  it("keeps the approved per-member base fruit of 60 / 30 / 10", () => {
    expect(TERRACE_BASE_FRUIT).toEqual([60, 30, 10]);
  });

  it("keeps six approved outcomes for each event tier", () => {
    for (const tier of [1, 2, 3, 4] as const) expect(TERRACE_EVENTS[tier]).toHaveLength(6);
  });

  it("maps event rolls onto the approved tier cuts", () => {
    expect([0.699, 0.7, 0.86, 0.94, 0.98].map((roll) => eventTier(roll, false))).toEqual([0, 1, 2, 3, 4]);
    expect([0.649, 0.65, 0.83, 0.92, 0.97].map((roll) => eventTier(roll, true))).toEqual([0, 1, 2, 3, 4]);
  });

  it("keeps the approved strike quotas", () => {
    expect(TAP_QUOTA.mark).toBe(3);
    expect(TAP_QUOTA.daily).toBe(21);
    expect(TAP_QUOTA.weekly).toBe(1120);
  });

  it("keeps one threshold row per approved rank band", () => {
    expect(BOARD_THRESHOLDS).toHaveLength(RANK_BANDS.length);
    expect(BOARD_THRESHOLDS[0]).toEqual({ harmony: 111000, craft: 105, breach: 2750 });
    expect(BOARD_THRESHOLDS[6]).toEqual({ harmony: 0, craft: 95, breach: 2600 });
  });

  it("marks every 天工靈符 as approved or pending", () => {
    expect(TALISMANS).toHaveLength(12);
    expect(TALISMANS.filter((t) => t.state === "approved").map((t) => t.code)).toEqual(["T04", "T06"]);
    expect(TALISMANS[0].name).toBe("天工保底符");
  });
});
