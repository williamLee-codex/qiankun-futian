import type { SignInSnapshot } from "../../signInBridge";

/**
 * 今日可簽的日數。
 *
 * 只採伺服器權威欄位 todayClaimDay，其次 cycleDay。伺服器未提供時回 undefined，
 * 不得把第一個漏簽日期當成今日。
 */
export function resolveClaimableDay(snapshot: SignInSnapshot | null | undefined): number | undefined {
  if (!snapshot) return undefined;
  const explicit = snapshot.todayClaimDay ?? snapshot.cycleDay;
  if (typeof explicit !== "number" || !Number.isInteger(explicit)) return undefined;
  return explicit >= 1 && explicit <= 30 ? explicit : undefined;
}

/** 該日是否為今日可領取格。 */
export function isClaimableToday(snapshot: SignInSnapshot | null | undefined, day: number): boolean {
  return snapshot?.todayClaimable === true && resolveClaimableDay(snapshot) === day;
}
