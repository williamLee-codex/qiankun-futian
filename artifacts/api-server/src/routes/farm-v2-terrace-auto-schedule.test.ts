// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseCandidate, runAutoHitSchedule } from "./farm-v2-terrace-auto-schedule";

const team = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const actor = "11111111-2222-3333-4444-555555555555";
const other = "99999999-8888-7777-6666-555555555555";
const day = "2026-12-14";
const candidate = { teamId: team, actorId: actor, day, plan: [{ layer: 1, slot: 3 }] };

describe("自動開荒排程", () => {
  it("does nothing at all when the schedule is closed", async () => {
    let listed = 0, ran = 0;
    const pass = await runAutoHitSchedule({ enabled: () => false, candidates: async () => { listed++; return [candidate]; }, run: async () => { ran++; return { status: "ok" }; } });
    expect(pass.disabled).toBe(true);
    expect([listed, ran]).toEqual([0, 0]);
  });

  it("only runs candidates whose plan is complete approved data", async () => {
    const seen: unknown[] = [];
    const pass = await runAutoHitSchedule({
      enabled: () => true,
      candidates: async () => [
        candidate,
        { ...candidate, teamId: "nope" },
        { ...candidate, actorId: "nope" },
        { ...candidate, day: "14-12-2026" },
        { ...candidate, plan: [] },
        { ...candidate, plan: [{ layer: 1, slot: 0 }] },
        { ...candidate, plan: [{ layer: "1", slot: 3 }] },
      ],
      run: async (c) => { seen.push(c); return { status: "ok" }; },
    });
    expect(seen).toEqual([{ teamId: team, actorId: actor, day, plan: [{ layer: 1, slot: 3 }] }]);
    expect(pass.ran).toBe(1);
    expect(pass.skipped).toBe(6);
  });

  it("stops striking a player who turned the switch off mid-pass", async () => {
    let ran = 0;
    const pass = await runAutoHitSchedule({
      enabled: () => true,
      candidates: async () => [candidate, { ...candidate, actorId: other }],
      stillEligible: async (c) => c.actorId !== other,
      run: async () => { ran++; return { status: "ok" }; },
    });
    expect(ran).toBe(1);
    expect(pass.skipped).toBe(1);
    expect(pass.results.map((r) => r.actorId)).toEqual([actor]);
  });

  it("keeps going when one player fails and reports it as unconfirmed", async () => {
    const pass = await runAutoHitSchedule({
      enabled: () => true,
      candidates: async () => [candidate, { ...candidate, actorId: other }],
      run: async (c) => { if (c.actorId === actor) throw new Error("boom"); return { status: "quota_spent" }; },
    });
    expect(pass.ran).toBe(0);
    expect(pass.skipped).toBe(2);
    expect(pass.results).toEqual([
      { teamId: team, actorId: actor, status: "unconfirmed" },
      { teamId: team, actorId: other, status: "quota_spent" },
    ]);
  });

  it("counts a repeat of the same day as a run, not a new strike", async () => {
    const pass = await runAutoHitSchedule({ enabled: () => true, candidates: async () => [candidate], run: async () => ({ status: "already_ran" }) });
    expect(pass.ran).toBe(1);
    expect(pass.results[0].status).toBe("already_ran");
  });

  it("rejects a candidate that carries no plan", () => {
    expect(parseCandidate({ teamId: team, actorId: actor, day })).toBeUndefined();
    expect(parseCandidate({ ...candidate, plan: [{ layer: 0, slot: 1 }] })).toBeUndefined();
  });
});

it("isolates a failed authority read and runs the next eligible player", async () => {
  const seen: string[] = [];
  const pass = await runAutoHitSchedule({
    enabled: () => true,
    candidates: async () => [candidate, { ...candidate, actorId: other }],
    stillEligible: async ({ actorId }) => {
      if (actorId === actor) throw new Error("authority unavailable");
      return true;
    },
    run: async ({ actorId }) => {
      seen.push(actorId);
      return { status: "ok" };
    },
  });
  expect(seen).toEqual([other]);
  expect(pass).toEqual({ ran: 1, skipped: 1, results: [
    { teamId: team, actorId: actor, status: "unconfirmed" },
    { teamId: team, actorId: other, status: "ok" },
  ] });
});
