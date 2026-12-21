import { describe, expect, it } from "vitest";
import type { SignInSnapshot } from "../../signInBridge";
import { isClaimableToday, resolveClaimableDay } from "./signInClaimableDay";

const base = { status: "ok" } as SignInSnapshot;

describe("今日可簽日數", () => {
  it("uses the day the server names", () => {
    expect(resolveClaimableDay({ ...base, todayClaimDay: 6, cycleDay: 6 })).toBe(6);
    expect(isClaimableToday({ ...base, todayClaimDay: 6, todayClaimable: true }, 6)).toBe(true);
  });

  it("falls back to the first unsigned day when the server omits the day", () => {
    // 第 6 日尚未簽到：伺服器只說可簽，未帶 todayClaimDay／cycleDay。
    const snapshot: SignInSnapshot = { ...base, todayClaimable: true, signedDays: [1, 2, 3, 4, 5] };
    expect(resolveClaimableDay(snapshot)).toBe(6);
    expect(isClaimableToday(snapshot, 6)).toBe(true);
    expect(isClaimableToday(snapshot, 7)).toBe(false);
  });

  it("counts a makeup day as done when looking for the next unsigned day", () => {
    const snapshot: SignInSnapshot = { ...base, todayClaimable: true, signedDays: [1, 2, 4, 5], makeupDays: [3] };
    expect(resolveClaimableDay(snapshot)).toBe(6);
  });

  it("never marks a day claimable when the server says it is not", () => {
    expect(isClaimableToday({ ...base, todayClaimable: false, signedDays: [1, 2, 3, 4, 5] }, 6)).toBe(false);
    expect(isClaimableToday(null, 6)).toBe(false);
  });

  it("returns nothing once all thirty days are done", () => {
    const all = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(resolveClaimableDay({ ...base, signedDays: all })).toBeUndefined();
  });
});
