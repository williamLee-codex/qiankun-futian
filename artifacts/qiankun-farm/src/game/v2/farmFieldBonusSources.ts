/** Optional projection returned only by the authenticated Farm state or bonuses API.
 * An event notice identifies a published window, not an amount to parse or credit.
 * Only the settlement service can mark these percentages as applied.
 */
export type FarmFieldBonusSources = {
  friendship?: {
    activeFriendCount: number;
    applied: boolean;
    growthPercent?: number;
    harvestPercent?: number;
  };
  activities?: readonly {
    id: string;
    title: string;
    status: "published";
    source: "announcement" | "inbox";
    applied: boolean;
    startsAt: string;
    endsAt: string;
    growthPercent?: number;
    harvestPercent?: number;
  }[];
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function receivedTime(value: unknown): number | undefined {
  if (typeof value !== "string" || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

function appliedPercentages(value: Record<string, unknown>) {
  const { growthPercent, harvestPercent } = value;
  return value.applied === true &&
    typeof growthPercent === "number" && Number.isFinite(growthPercent) && growthPercent >= 0 &&
    typeof harvestPercent === "number" && Number.isFinite(harvestPercent) && harvestPercent >= 0
    ? { growthPercent, harvestPercent }
    : undefined;
}

/** Decode strictly for display; nothing here applies a bonus to the game state. */
export function readFarmFieldBonusSources(value: unknown, now: number) {
  const root = record(value);
  const friends = record(root?.friendship);
  const count = friends?.activeFriendCount;
  const friendship = friends && typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? { count, effects: appliedPercentages(friends) } : undefined;
  const activities: { id: string; title: string; endsAt: number; effects?: ReturnType<typeof appliedPercentages> }[] = [];
  const seen = new Set<string>();
  for (const raw of (Array.isArray(root?.activities) ? root.activities : [])) {
    const event = record(raw);
    if (!event || event.status !== "published" ||
      (event.source !== "announcement" && event.source !== "inbox") ||
      typeof event.id !== "string" || !event.id.trim() || seen.has(event.id) ||
      typeof event.title !== "string" || !event.title.trim() || event.title.length > 100) continue;
    const startsAt = receivedTime(event.startsAt);
    const endsAt = receivedTime(event.endsAt);
    if (startsAt == null || endsAt == null || startsAt > now || endsAt <= now) continue;
    seen.add(event.id);
    activities.push({ id: event.id, title: event.title.trim(), endsAt, effects: appliedPercentages(event) });
  }
  activities.sort((a, b) => a.endsAt - b.endsAt || a.id.localeCompare(b.id));
  return { friendship, activities };
}
