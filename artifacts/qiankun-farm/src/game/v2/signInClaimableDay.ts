import type { SignInSnapshot } from "../../signInBridge";

/**
 * 今日可簽的日數。
 *
 * 伺服器若只回 todayClaimable 而沒有 todayClaimDay／cycleDay，畫面先前會找不到
 * 任何「今天」，導致第 N 天格子呈灰色卻仍可從浮動按鈕簽到。此處改為退回
 * 第一個尚未簽到（含補簽）的日數，僅用於顯示，不改變任何獎勵或週期規則。
 */
export function resolveClaimableDay(snapshot: SignInSnapshot | null | undefined): number | undefined {
  if (!snapshot) return undefined;
  const explicit = snapshot.todayClaimDay ?? snapshot.cycleDay;
  if (typeof explicit === "number" && explicit >= 1 && explicit <= 30) return explicit;
  const done = new Set<number>([...(snapshot.signedDays ?? []), ...(snapshot.makeupDays ?? [])]);
  for (let day = 1; day <= 30; day += 1) if (!done.has(day)) return day;
  return undefined;
}

/** 該日是否為今日可領取格。 */
export function isClaimableToday(snapshot: SignInSnapshot | null | undefined, day: number): boolean {
  return snapshot?.todayClaimable === true && resolveClaimableDay(snapshot) === day;
}
