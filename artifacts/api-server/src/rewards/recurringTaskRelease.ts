/** Keep the old reward claims until the scheduled start of a full Taipei week. */
export function recurringTasksOpen(startAt: string | undefined, now = Date.now()): boolean {
  if (!startAt || !/^\d{4}-\d{2}-\d{2}T21:00:00Z$/.test(startAt)) return false;
  const start = new Date(startAt);
  return Number.isFinite(start.getTime()) && start.toISOString().replace(".000Z", "Z") === startAt &&
    start.getUTCDay() === 0 && now >= start.getTime();
}
