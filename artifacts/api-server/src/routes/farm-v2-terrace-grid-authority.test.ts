import { describe, expect, it } from "vitest";
import { createTerraceGridAuthority, runAutoDaily, setAutoOptIn, type TerraceSql } from "./farm-v2-terrace-grid-authority";

const team = "11111111-1111-4111-8111-111111111111";
const actor = "22222222-2222-4222-8222-222222222222";
const request = "33333333-3333-4333-8333-333333333333";
const week = "2026-12-14";

function stub(...answers: readonly (readonly Record<string, unknown>[])[]) {
  const calls: { text: string; params: readonly unknown[] }[] = [];
  const sql: TerraceSql = async (text, params) => {
    calls.push({ text, params });
    return { rows: answers[Math.min(calls.length - 1, answers.length - 1)] };
  };
  return { sql, calls };
}

describe("terrace grid authority", () => {
  it("projects a manual strike onto the client contract", async () => {
    const receipt = { status: "ok", slot: 2, kind: "mark", damage: 1, marks: 4,
      stamp_remaining: 2, assist_remaining: 0, remaining: 2, layer_cleared: false, week_key: week };
    const { sql, calls } = stub([{ receipt }], [{ damage: 1, capacity: 1 }]);
    const run = createTerraceGridAuthority(sql);
    const out = await run({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "tap", parameters: { slot: 2, auto: false } }) as Record<string, unknown>;
    expect(out).toEqual({ status: "ok", slot: 2, kind: "mark", damage: 1, barrier_left: 0, cleared: false,
      marks: 4, quota: { stamp_remaining: 2, assist_remaining: 0, remaining: 2 }, event: null });
    expect(calls[0].text).toContain("farm_v2_terrace.hit_at");
    expect(calls[0].params).toEqual([team, actor, request, week, 1, 2]);
  });

  it("refuses a stale screen week without calling the strike", async () => {
    const { sql, calls } = stub([{ receipt: { status: "stale_week" } }]);
    const run = createTerraceGridAuthority(sql);
    const out = await run({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "tap", parameters: { slot: 1, auto: false } }) as Record<string, unknown>;
    expect(out).toEqual({ status: "unconfirmed" });
    expect(calls).toHaveLength(1);
  });

  it("maps settled and unsettled refusals apart", async () => {
    const run = createTerraceGridAuthority(stub([{ receipt: { status: "daily_limit" } }]).sql);
    expect(await run({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "tap", parameters: { slot: 1, auto: false } })).toEqual({ status: "daily_limit" });
    const blocked = createTerraceGridAuthority(stub([{ receipt: { status: "already_clear" } }]).sql);
    expect(await blocked({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "tap", parameters: { slot: 1, auto: false } })).toEqual({ status: "slot_not_strikeable" });
  });

  it("strikes the first standing tile for 自動開荒", async () => {
    const receipt = { status: "ok", slot: 3, kind: "mark", damage: 1, marks: 1,
      stamp_remaining: 2, assist_remaining: 0, remaining: 2, layer_cleared: false };
    const { sql, calls } = stub([{ slot: 3 }], [{ receipt }], [{ damage: 1, capacity: 1 }]);
    const run = createTerraceGridAuthority(sql);
    const out = await run({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "tap", parameters: { slot: null, auto: true } }) as Record<string, unknown>;
    expect(out.kind).toBe("auto");
    expect(out.slot).toBe(3);
    expect(calls[0].text).toContain("damage < capacity");
    expect(calls[1].params).toEqual([team, actor, request, week, 1, 3]);
  });

  it("keeps talisman and damage refusals inside the client vocabulary", async () => {
    const activate = createTerraceGridAuthority(stub([{ receipt: { status: "active" } }]).sql);
    expect(await activate({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "talisman", parameters: { id: "T01" } })).toEqual({ status: "ok" });
    const damage = createTerraceGridAuthority(stub([{ receipt: { status: "rock_required" } }]).sql);
    expect(await damage({ actorId: actor, teamId: team, week, layer: 1, requestId: request,
      operation: "damage", parameters: { id: "T04", slot: 1 } })).toEqual({ status: "rock_required" });
  });

  it("shows the granted event on the strike receipt", async () => {
    const receipt = { status: "ok", slot: 1, kind: "mark", damage: 1, marks: 2,
      stamp_remaining: 2, assist_remaining: 0, remaining: 2, layer_cleared: false };
    const { sql, calls } = stub([{ receipt }], [{ damage: 1, capacity: 1 }],
      [{ receipt: { status: "granted", tier: "manifest", creation: 5 } }]);
    const run = createTerraceGridAuthority(sql);
    const out = await run({ actorId: actor, teamId: team, week, layer: 2, requestId: request,
      operation: "tap", parameters: { slot: 1, auto: false } }) as Record<string, unknown>;
    expect(calls[2].text).toContain("farm_v2_terrace.event_grant_at");
    expect(out.event).toEqual({ tier: 3, at: expect.any(Number), label: expect.any(String), sprite_code: "manifest-03" });
  });

  it("pays no event when the roll is none", async () => {
    const receipt = { status: "ok", slot: 1, kind: "mark", damage: 1, marks: 2,
      stamp_remaining: 2, assist_remaining: 0, remaining: 2, layer_cleared: false };
    const { sql } = stub([{ receipt }], [{ damage: 1, capacity: 1 }], [{ receipt: { status: "none", tier: "none" } }]);
    const out = await createTerraceGridAuthority(sql)({ actorId: actor, teamId: team, week, layer: 1,
      requestId: request, operation: "tap", parameters: { slot: 1, auto: false } }) as Record<string, unknown>;
    expect(out.event).toBeNull();
  });

  it("runs 自動開荒 once for the existing scheduler", async () => {
    const { sql, calls } = stub([{ receipt: { status: "ok", attempts: 2, applied: 2 } }]);
    const out = await runAutoDaily(sql, { teamId: team, actorId: actor, day: week,
      plan: [{ layer: 1, slot: 1 }, { layer: 1, slot: 2 }] }) as Record<string, unknown>;
    expect(out).toEqual({ status: "ok", attempts: 2, applied: 2 });
    expect(calls[0].text).toContain("auto_hit_run_at");
    expect(calls[0].params[2]).toBe(JSON.stringify([{ layer: 1, slot: 1 }, { layer: 1, slot: 2 }]));
  });

  it("toggles 自動開荒 without granting the right", async () => {
    const { sql, calls } = stub([{ receipt: { status: "ok", entitled: false, enabled: true, runs_today: 0 } }]);
    const out = await setAutoOptIn(sql, { teamId: team, actorId: actor, week, enabled: true });
    expect(out).toEqual({ status: "ok", entitled: false, enabled: true, runs_today: 0 });
    expect(calls[0].text).toContain("auto_hunt_set_opt_in_at");
    expect(calls[0].params[3]).toBe(true);
  });

  it("closes 共工 until the commit authority answers", async () => {
    const run = createTerraceGridAuthority(stub([{ receipt: { status: "authority_unavailable" } }]).sql);
    expect(await run({ actorId: actor, teamId: team, week, layer: 13, requestId: request,
      operation: "gonggong", parameters: {} })).toEqual({ status: "unconfirmed" });
  });
});
