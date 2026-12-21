import { describe, expect, it } from "vitest";
import type { SignInSnapshot } from "../../signInBridge";
import { isClaimableToday, resolveClaimableDay } from "./signInClaimableDay";

const base = { status: "ok" } as SignInSnapshot;

describe("今日可簽日數", () => {
  it("uses the day the server names", () => {
    expect(resolveClaimableDay({ ...base, todayClaimDay: 6, cycleDay: 6 })).toBe(6);
    expect(isClaimableToday({ ...base, todayClaimDay: 6, todayClaimable: true }, 6)).toBe(true);
  });

  it("never invents today from the first missed day", () => {
    // 伺服器未給 todayClaimDay／cycleDay：不得把第 6 日當成今日。
    const snapshot: SignInSnapshot = { ...base, todayClaimable: true, signedDays: [1, 2, 3, 4, 5] };
    expect(resolveClaimableDay(snapshot)).toBeUndefined();
    expect(isClaimableToday(snapshot, 6)).toBe(false);
  });

  it("falls back to the server's cycleDay only", () => {
    const snapshot: SignInSnapshot = { ...base, todayClaimable: true, cycleDay: 6, signedDays: [1, 2, 3, 4, 5] };
    expect(resolveClaimableDay(snapshot)).toBe(6);
    expect(isClaimableToday(snapshot, 6)).toBe(true);
  });

  it("never marks a day claimable when the server says it is not", () => {
    expect(isClaimableToday({ ...base, todayClaimable: false, signedDays: [1, 2, 3, 4, 5] }, 6)).toBe(false);
    expect(isClaimableToday(null, 6)).toBe(false);
  });

  it("returns nothing when the server reports no day at all", () => {
    const all = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(resolveClaimableDay({ ...base, signedDays: all })).toBeUndefined();
    expect(resolveClaimableDay(null)).toBeUndefined();
  });
});
