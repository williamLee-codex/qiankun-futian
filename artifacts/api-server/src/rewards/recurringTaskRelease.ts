/** Server-owned time gates; all dates are Taipei 05:00 boundaries. */
function parseReset(startAt: string | undefined): Date | null {
  if (!startAt || !/^\d{4}-\d{2}-\d{2}T21:00:00Z$/.test(startAt)) return null;
  const start = new Date(startAt);
  return Number.isFinite(start.getTime()) && start.toISOString().replace(".000Z", "Z") === startAt ? start : null;
}
export function recurringTasksOpen(startAt: string | undefined, now = Date.now()): boolean {
  const start = parseReset(startAt);
  return !!start && start.getUTCDay() === 0 && now >= start.getTime();
}
export function farmTaskRelease(dailyAt: string | undefined, weeklyAt: string | undefined, now = Date.now()) {
  const weekly = recurringTasksOpen(weeklyAt, now);
  const dailyStart = parseReset(dailyAt);
  return { daily: weekly || (!!dailyStart && now >= dailyStart.getTime()), weekly };
}
