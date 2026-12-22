import { describe, expect, it } from "vitest";
import { attendanceBadge, starRows, starSequence, APPEARANCE_CAP, perfectBadgeCount } from "./attendanceBadgeRules";

const tierAt = (n: number) => attendanceBadge(n)?.tier;

describe("全勤徽章品階", () => {
  it("maps every band to its badge", () => {
    expect([1, 4].every(n => tierAt(n) === "green")).toBe(true);
    expect([5, 9].every(n => tierAt(n) === "blue")).toBe(true);
    expect([10, 19].every(n => tierAt(n) === "purple")).toBe(true);
    expect([20, 29].every(n => tierAt(n) === "gold")).toBe(true);
    expect([30, 39].every(n => tierAt(n) === "red")).toBe(true);
    expect([40, 49].every(n => tierAt(n) === "tricolor")).toBe(true);
    expect([50, 99].every(n => tierAt(n) === "rainbow")).toBe(true);
  });

  it("holds the boundary transitions you asked for", () => {
    for (const [before, after, nextTier] of [
      [4, 5, "blue"], [9, 10, "purple"], [19, 20, "gold"], [29, 30, "red"],
      [39, 40, "tricolor"], [49, 50, "rainbow"],
    ] as const) {
      expect(tierAt(before)).not.toBe(nextTier);
      expect(tierAt(after)).toBe(nextTier);
    }
    // 99→100 不換階：維持 99 次外觀，累積次數照記。
    expect(tierAt(100)).toBe(tierAt(99));
    expect(attendanceBadge(100)!.capped).toBe(true);
    expect(attendanceBadge(99)!.capped).toBe(false);
  });

  it("starts each band without stars", () => {
    for (const start of [1, 5, 10, 20, 30, 40, 50]) {
      const state = attendanceBadge(start)!;
      expect([state.redStars, state.goldStars]).toEqual([0, 0]);
    }
  });

  it("shows the examples from the brief", () => {
    expect([attendanceBadge(10)!.redStars, attendanceBadge(10)!.goldStars]).toEqual([0, 0]);
    expect([attendanceBadge(14)!.redStars, attendanceBadge(14)!.goldStars]).toEqual([0, 4]);
    expect([attendanceBadge(15)!.redStars, attendanceBadge(15)!.goldStars]).toEqual([1, 0]);
    expect([attendanceBadge(19)!.redStars, attendanceBadge(19)!.goldStars]).toEqual([1, 4]);
    expect([attendanceBadge(20)!.redStars, attendanceBadge(20)!.goldStars]).toEqual([0, 0]);
    expect([attendanceBadge(99)!.redStars, attendanceBadge(99)!.goldStars]).toEqual([9, 4]);
  });

  it("keeps counting past 99 without cutting the total", () => {
    const state = attendanceBadge(137)!;
    expect(state.tier).toBe("rainbow");
    expect([state.redStars, state.goldStars]).toEqual([9, 4]);
    expect(state.capped).toBe(true);
    expect(state.cumulative).toBe(137);
    expect(APPEARANCE_CAP).toBe(99);
  });

  it("shows no badge before the first completed cycle", () => {
    for (const value of [0, -3, null, undefined, Number.NaN]) expect(attendanceBadge(value as number)).toBeNull();
  });
});

describe("星級排列", () => {
  it("puts red stars on the left and gold on the right", () => {
    expect(starSequence(attendanceBadge(19))).toEqual(["red", "gold", "gold", "gold", "gold"]);
    expect(starSequence(attendanceBadge(14))).toEqual(["gold", "gold", "gold", "gold"]);
  });

  it("splits a long run into two rows", () => {
    expect(starRows(starSequence(attendanceBadge(99)))).toHaveLength(2);
    expect(starRows(starSequence(attendanceBadge(14)))).toHaveLength(1);
    expect(starRows([])).toEqual([]);
  });
});

describe("累積全勤來源", () => {
  it("uses perfectBadges and ignores the finished-cycle counter", () => {
    expect(perfectBadgeCount({ perfectBadges: 7 })).toBe(7);
    expect(perfectBadgeCount({ perfectBadges: 0 })).toBe(0);
    // 已結束 40 個週期但沒有全勤紀錄：不得顯示任何品階。
    expect(perfectBadgeCount({ perfectBadges: undefined } as never)).toBeNull();
    expect(attendanceBadge(perfectBadgeCount({ perfectBadges: null }))).toBeNull();
  });
});
