import { describe, expect, it, vi } from "vitest";
import {
  countsFrom, makeTaskCounter, periodBounds, periodCounts, taskEventFor,
  type FarmTaskEvent,
} from "./farm-v2-task-counter";

const user = "11111111-1111-4111-8111-111111111111";
const request = "22222222-2222-4222-8222-222222222222";
// 2026-12-16 00:30 in Asia/Taipei.
const at = Date.UTC(2026, 11, 15, 16, 30);
const event = (action: FarmTaskEvent["action"], occurredAt: number, landId = 1): FarmTaskEvent =>
  ({ userId: user, requestId: request, action, landId, occurredAt });

describe("task event", () => {
  it("accepts only a real operation with a request id and a land", () => {
    expect(taskEventFor({ userId: user, requestId: request, action: "sow", landId: 3, at }))
      .toEqual({ userId: user, requestId: request, action: "sow", landId: 3, occurredAt: at });
    expect(taskEventFor({ userId: user, requestId: request, action: "harvest", at }).landId).toBeNull();
    expect(() => taskEventFor({ userId: "nope", requestId: request, action: "sow", at })).toThrow("TASK_EVENT_IDENTITY");
    expect(() => taskEventFor({ userId: user, requestId: "nope", action: "sow", at })).toThrow("TASK_EVENT_REQUEST");
    expect(() => taskEventFor({ userId: user, requestId: request, action: "autoSow", at })).toThrow("TASK_EVENT_ACTION");
    expect(() => taskEventFor({ userId: user, requestId: request, action: "sow", landId: 0, at })).toThrow("TASK_EVENT_LAND");
  });

  it("uses the farm day and week boundaries", () => {
    const bounds = periodBounds(at);
    expect(new Date(bounds.dayStart).toISOString()).toBe("2026-12-15T16:00:00.000Z");
    expect(new Date(bounds.dayEnd).toISOString()).toBe("2026-12-16T16:00:00.000Z");
    // 2026-12-16 is a Wednesday, so the week starts on Monday 2026-12-14.
    expect(new Date(bounds.weekStart).toISOString()).toBe("2026-12-13T16:00:00.000Z");
  });

  it("counts the day and the week apart", () => {
    const counts = periodCounts([
      event("sow", at - 1000), event("harvest", at - 2000),
      event("sow", at - 2 * 86400000), event("assist", at - 2 * 86400000),
      event("sow", at - 9 * 86400000),
    ], at);
    expect(counts.daily).toMatchObject({ sow: 1, harvest: 1 });
    expect(counts.weekly).toMatchObject({ sow: 2, harvest: 1, assist: 1 });
    expect(countsFrom([])).toMatchObject({ sow: 0, harvest: 0, visit: 0, assist: 0 });
  });
});

describe("task counter", () => {
  function store() {
    const rows = new Set<string>();
    const query = vi.fn(async (_sql: string, values: readonly unknown[]) => {
      const key = `${values[1]}:${values[2]}:${values[3]}`;
      if (rows.has(key)) return { rows: [{ result: "duplicate" }] };
      rows.add(key);
      return { rows: [{ result: "recorded" }] };
    });
    return { rows, query };
  }

  it("counts every land of one operation once", async () => {
    const { query } = store();
    const count = makeTaskCounter(query, () => at);
    expect(await count(user, request, "harvest", [1, 2, 3])).toMatchObject({ recorded: 3, duplicate: 0, status: "counted" });
  });

  it("treats a retried request as a duplicate", async () => {
    const { query } = store();
    const count = makeTaskCounter(query, () => at);
    await count(user, request, "sow", [1]);
    expect(await count(user, request, "sow", [1])).toMatchObject({ recorded: 0, duplicate: 1 });
  });

  it("counts nothing when the operation touched no land", async () => {
    const { query } = store();
    expect(await makeTaskCounter(query, () => at)(user, request, "sow", []))
      .toMatchObject({ status: "skipped", recorded: 0 });
    expect(query).not.toHaveBeenCalled();
  });

  it("never fails the farm operation it observes", async () => {
    const count = makeTaskCounter(async () => { throw new Error("table missing"); }, () => at);
    expect(await count(user, request, "sow", [1])).toMatchObject({ status: "unavailable", recorded: 0 });
    expect(await count("nope", request, "sow", [1])).toMatchObject({ status: "unavailable" });
  });

  it("refuses an answer it cannot read", async () => {
    const count = makeTaskCounter(async () => ({ rows: [{ result: "weird" }] }), () => at);
    expect(await count(user, request, "sow", [1])).toMatchObject({ status: "unavailable" });
  });
});
