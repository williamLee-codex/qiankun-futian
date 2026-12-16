/**
 * Daily and weekly farm tasks count successful operations. The authoritative
 * counters live in `farm_v2_rewards.recurring_tasks`, so this module records one
 * event per successful operation into its own table and exposes the counts that
 * function needs. It never touches a wallet or warehouse ledger.
 */
export const FARM_TASK_ACTIONS = [
  "sow", "harvest", "visit", "borrow", "feed", "talisman", "synthesize", "assist",
] as const;
export type FarmTaskAction = (typeof FARM_TASK_ACTIONS)[number];

export const DAILY_TASK_ACTIONS: readonly FarmTaskAction[] = Object.freeze(["sow", "harvest"]);
export const WEEKLY_TASK_ACTIONS: readonly FarmTaskAction[] = Object.freeze([
  "visit", "borrow", "feed", "talisman", "synthesize", "assist",
]);

export type FarmTaskEvent = Readonly<{
  userId: string; requestId: string; action: FarmTaskAction;
  landId: number | null; occurredAt: number;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isFarmTaskAction(value: unknown): value is FarmTaskAction {
  return typeof value === "string" && (FARM_TASK_ACTIONS as readonly string[]).includes(value);
}

export function taskEventFor(input: {
  userId: unknown; requestId: unknown; action: unknown; landId?: unknown; at: number;
}): FarmTaskEvent {
  if (typeof input.userId !== "string" || !uuid.test(input.userId)) throw new Error("TASK_EVENT_IDENTITY");
  if (typeof input.requestId !== "string" || !uuid.test(input.requestId)) throw new Error("TASK_EVENT_REQUEST");
  if (!isFarmTaskAction(input.action)) throw new Error("TASK_EVENT_ACTION");
  const landId = input.landId ?? null;
  if (landId !== null && (typeof landId !== "number" || !Number.isSafeInteger(landId) || landId < 1)) {
    throw new Error("TASK_EVENT_LAND");
  }
  if (!Number.isFinite(input.at)) throw new Error("TASK_EVENT_TIME");
  return {
    userId: input.userId.toLowerCase(), requestId: input.requestId.toLowerCase(),
    action: input.action, landId: landId as number | null, occurredAt: input.at,
  };
}

/**
 * A repeated request id is the same operation, so the database keeps the first
 * row and the counter reports it as a duplicate instead of counting twice.
 */
export type TaskEventStore = {
  record(event: FarmTaskEvent): Promise<"recorded" | "duplicate">;
};

export type TaskCounterQuery = (sql: string, values: readonly unknown[]) => Promise<{ rows: unknown[] }>;

/**
 * Counts one event per (request id, action, land). A retried request is the same
 * operation, so the counter reports it as a duplicate instead of counting twice,
 * and a counter failure never fails the farm operation it observes.
 */
export function makeTaskCounter(query: TaskCounterQuery, now: () => number = Date.now) {
  return async function count(
    userId: unknown, requestId: unknown, action: FarmTaskAction, lands: readonly unknown[],
  ): Promise<{ action: FarmTaskAction; recorded: number; duplicate: number; status: "counted" | "skipped" | "unavailable" }> {
    if (lands.length === 0) return { action, recorded: 0, duplicate: 0, status: "skipped" };
    let recorded = 0;
    let duplicate = 0;
    try {
      for (const land of lands) {
        const event = taskEventFor({ userId, requestId, action, landId: land, at: now() });
        const { rows } = await query(
          "select farm_v2_task_event_record($1::uuid,$2::uuid,$3::text,$4::int,$5::timestamptz) as result",
          [event.userId, event.requestId, event.action, event.landId, new Date(event.occurredAt).toISOString()],
        );
        const outcome = (rows[0] as { result?: unknown } | undefined)?.result;
        if (outcome === "recorded") recorded += 1;
        else if (outcome === "duplicate") duplicate += 1;
        else throw new Error("TASK_EVENT_UNCONFIRMED");
      }
      return { action, recorded, duplicate, status: "counted" };
    } catch {
      return { action, recorded: 0, duplicate: 0, status: "unavailable" };
    }
  };
}

export async function recordTaskEvent(store: TaskEventStore, event: FarmTaskEvent) {
  return store.record(event);
}

export type TaskCounts = Record<FarmTaskAction, number>;

const zero = (): TaskCounts =>
  Object.fromEntries(FARM_TASK_ACTIONS.map(action => [action, 0])) as TaskCounts;

export function countsFrom(events: readonly { action: FarmTaskAction }[]): TaskCounts {
  const counts = zero();
  for (const event of events) if (isFarmTaskAction(event.action)) counts[event.action] += 1;
  return counts;
}

/** Day and ISO week boundaries in the farm's own time zone. */
export function zoneOffsetMs(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(at / 1000) * 1000;
}

export function periodBounds(at: number, zone = "Asia/Taipei") {
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(at)).split("-").map(Number);
  const guess = Date.UTC(local[0]!, local[1]! - 1, local[2]!);
  const dayStart = guess - zoneOffsetMs(guess, zone);
  const isoWeekday = new Date(guess).getUTCDay() || 7;
  const weekStart = dayStart - (isoWeekday - 1) * 86400000;
  return { dayStart, weekStart, dayEnd: dayStart + 86400000, weekEnd: weekStart + 7 * 86400000 };
}

export function periodCounts(events: readonly FarmTaskEvent[], at: number) {
  const bounds = periodBounds(at);
  return {
    daily: countsFrom(events.filter(event => event.occurredAt >= bounds.dayStart && event.occurredAt < bounds.dayEnd)),
    weekly: countsFrom(events.filter(event => event.occurredAt >= bounds.weekStart && event.occurredAt < bounds.weekEnd)),
  };
}
