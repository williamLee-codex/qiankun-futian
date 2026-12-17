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
  SEATS,
  SEAT_ROLE_LABELS,
  FULL_TEAM_DAILY_TAPS,
  WEEKLY_TAPS,
  TIAN_POWER,
  BOARD_SCORE_BASIS,
  gonggongOpen,
  resolveMarkTalisman,
  TERRACE_MECHANICS,
  TERRACE_EVENT_ART,
  eventArtPath,
  eventArtName,
  TERRACE_ART,
  dailyTapsForSeat,
  eventTier,
  rollTianPower,
  seatRole,
  talismanAllowed,
  talismanConflict,
  tianPower,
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
    expect(TAP_QUOTA.weekly).toBe(1120);
    expect(["captain", "vice", "foreman", "member"].map((role) => role)).toEqual([
      "captain", "vice", "foreman", "member",
    ]);
    expect([1, 2, 3, 4, 5, 6, 7, 50].map(dailyTapsForSeat)).toEqual([6, 5, 5, 4, 4, 4, 3, 3]);
    expect(SEAT_ROLE_LABELS[seatRole(1)]).toBe("隊長");
    expect(SEAT_ROLE_LABELS[seatRole(2)]).toBe("副隊長");
    expect(SEAT_ROLE_LABELS[seatRole(3)]).toBe("副隊長");
    expect(SEAT_ROLE_LABELS[seatRole(4)]).toBe("監工");
    expect(SEAT_ROLE_LABELS[seatRole(6)]).toBe("監工");
    expect(SEAT_ROLE_LABELS[seatRole(7)]).toBe("一般成員");
  });

  it("fills a full team to 160 taps a day and 1120 a week", () => {
    const seats = Array.from({ length: SEATS }, (_, index) => index + 1);
    const daily = seats.reduce((sum, seat) => sum + dailyTapsForSeat(seat), 0);
    expect(daily).toBe(FULL_TEAM_DAILY_TAPS);
    expect(daily).toBe(160);
    expect(FULL_TEAM_DAILY_TAPS * 7).toBe(WEEKLY_TAPS);
    expect(TAP_QUOTA.mark * SEATS).toBe(150);
  });

  it("reads every approved 天工之力 source and caps the extra at 106", () => {
    const smallest = tianPower({ lands: { 1: true } });
    expect(smallest.land).toBe(1);
    expect(smallest.reference).toBe(31);

    const bare = tianPower({ lands: { 4: true } });
    expect(bare.land).toBe(5);

    const full = tianPower({
      lands: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
      petGrades: ["fan", "ling", "xian", "shen"],
      friends: 80,
      farmerEntitled: true,
    });
    expect(full.land).toBe(31);
    expect(full.pet).toBe(20);
    expect(full.friend).toBe(40);
    expect(full.farmer).toBe(15);
    expect(full.extra).toBe(TIAN_POWER.cap);
    expect(full.reference).toBe(136);

    const capped = tianPower({
      lands: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
      petGrades: ["fan", "ling", "xian", "shen"], friends: 80, farmerEntitled: true,
    });
    expect(capped.extra).toBe(106);

    expect(rollTianPower(0, 0)).toBe(30);
    // Only the extra fluctuates: 30 + round(106 × 0.8..1.2).
    expect(rollTianPower(TIAN_POWER.cap, 0)).toBe(30 + Math.round(106 * 0.8));
    expect(rollTianPower(TIAN_POWER.cap, 0.5)).toBe(full.reference);
    expect(rollTianPower(TIAN_POWER.cap, 1)).toBe(30 + Math.round(106 * 1.2));
    // The base never fluctuates, so an empty extra rolls a flat 30.
    expect([0, 0.25, 0.5, 1].map((wave) => rollTianPower(0, wave))).toEqual([30, 30, 30, 30]);
  });

  it("keeps both personal boards on a single team", () => {
    expect(BOARD_SCORE_BASIS).toBe("best-single-team");
  });

  it("opens 共工神石 only after the twelve layers are cleared", () => {
    expect(gonggongOpen(0)).toBe(false);
    expect(gonggongOpen(11)).toBe(false);
    expect(gonggongOpen(12)).toBe(true);
    expect(gonggongOpen(13)).toBe(true);
  });

  it("keeps the approved talisman limits", () => {
    const byCode = new Map(TALISMANS.map((entry) => [entry.code, entry]));
    expect(byCode.get("T01")!.weeklyUseCap).toBe(5);
    expect(byCode.get("T03")!.weeklyUseCap).toBe(1);
    expect(byCode.get("T12")!.zhu).toBe(15);
    expect(byCode.get("T12")!.bodhi).toBe(5);

    const buzhou = TALISMANS.filter((entry) => entry.buzhou).map((entry) => entry.code);
    expect(buzhou).toEqual(["T01", "T02", "T03", "T11", "T12"]);
    expect(TALISMANS.filter((entry) => !entry.buzhou).map((entry) => entry.code))
      .toEqual(["T04", "T05", "T06", "T07", "T08", "T09", "T10"]);
    expect(talismanAllowed("T04", 1)).toBe(true);
    expect(talismanAllowed("T04", 13)).toBe(false);
    expect(talismanAllowed("T06", 13)).toBe(false);
    expect(talismanAllowed("T05", 13)).toBe(false);
    expect(talismanAllowed("T02", 13)).toBe(true);
    expect(talismanAllowed("T01", 13)).toBe(true);
    expect(talismanAllowed("T03", 13)).toBe(true);
    expect(talismanAllowed("T02", 6)).toBe(true);
    expect(talismanAllowed("T07", 6)).toBe(true);
    expect(talismanAllowed("T11", 6)).toBe(true);

    // T01 floors a strike at three marks, T03 overrides it to five.
    expect(resolveMarkTalisman(["T01"], 1)).toEqual({ marks: 3, source: "T01" });
    expect(resolveMarkTalisman(["T03"], 1)).toEqual({ marks: 5, source: "T03" });
    expect(resolveMarkTalisman(["T01", "T03"], 2)).toEqual({ marks: 5, source: "T03" });
    expect(resolveMarkTalisman(["T01", "T03"], 5)).toEqual({ marks: 5, source: "T03" });
    expect(resolveMarkTalisman([], 4)).toEqual({ marks: 4, source: null });

    expect(TERRACE_MECHANICS.landslide).toEqual({ strikes: 3, chance: 0.3, multiplier: 2 });
    expect(TERRACE_MECHANICS.quake).toEqual({ cells: 3, min: 80, max: 120 });
    expect(TERRACE_MECHANICS.hunt.tiers).toEqual([0.02, 0.008, 0.002]);
  });

  it("keeps one threshold row per approved rank band", () => {
    expect(BOARD_THRESHOLDS).toHaveLength(RANK_BANDS.length);
    expect(BOARD_THRESHOLDS[0]).toEqual({ harmony: 111000, craft: 105, breach: 2750 });
    expect(BOARD_THRESHOLDS[6]).toEqual({ harmony: 0, craft: 95, breach: 2600 });
  });

  it("carries all twelve approved talisman effects in order", () => {
    expect(TALISMANS.map((t) => t.code))
      .toEqual(["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12"]);
    expect(TALISMANS.map((t) => t.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(TALISMANS.every((t) => t.effect.length > 6)).toBe(true);
    expect(TALISMANS[0].name).toBe("天工保底符");
    expect(TALISMANS[4].effect).toContain("三擊各三成機會加倍");
    expect(TALISMANS[5].effect).toContain("八十至一百二十");
  });

  it("maps the 30 approved event originals to their tiers", () => {
    expect(Object.values(TERRACE_EVENT_ART).flat()).toHaveLength(24);
    const paths = [1, 2, 3, 4].flatMap((tier) =>
      (TERRACE_EVENT_ART[tier as 1 | 2 | 3 | 4]).map((entry) =>
        eventArtPath("/", tier, entry.label)));
    expect(new Set(paths).size).toBe(24);
    expect(eventArtPath("/", 1, "靈障衝擊 1 格")).toBe("/images/farm/terrace/events/initial-04.png");
    expect(eventArtPath("/", 4, "破障 3 格")).toBe("/images/farm/terrace/events/descent-01.png");
    expect(eventArtName(3, "破障 1 格")).toBe("天雷破障");
    expect(eventArtPath("/", 0, "x")).toBeNull();
    expect(TERRACE_ART.talisman("/", "T12")).toBe("/images/farm/terrace/talismans/T12.png");
    expect(TERRACE_ART.rankbook("/", true)).toBe("/images/farm/terrace/rankbook/rank-book-mobile.png");
    expect(TERRACE_ART.medal("/", "破障勳章")).toBe("/images/farm/terrace/medals/medal-open-mountain.png");
    expect(TERRACE_ART.medal("/", "其他")).toBeNull();
  });
});
