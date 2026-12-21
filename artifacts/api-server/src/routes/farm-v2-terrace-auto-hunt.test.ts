// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createFarmTerraceAutoHunt } from "./farm-v2-terrace-auto-hunt";

const actor = "11111111-2222-3333-4444-555555555555";
const teamId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const week = "2026-12-14";

function harness(opts: { read?: any; optIn?: any; enabled?: boolean; appId?: string; actorId?: string | null } = {}) {
  const seen: any[] = [];
  const handler = createFarmTerraceAutoHunt(
    () => opts.enabled !== false,
    opts.read ?? (async (s: any) => { seen.push(["read", s]); return { status: "ok", entitled: true, enabled: false, runs_today: 0 }; }),
    opts.optIn ?? (async (s: any) => { seen.push(["optIn", s]); return { status: "ok", entitled: true, enabled: true, runs_today: 1 }; }),
  );
  const out: any = { code: 200 };
  const res: any = {
    locals: { authenticatedUserId: opts.actorId === undefined ? actor : opts.actorId, authenticatedAppId: opts.appId ?? "qiankun-futian" },
    setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; },
  };
  const invoke = handler as unknown as (a: unknown, b: unknown, c: unknown) => Promise<void>;
  return async (req: any) => { await invoke(req, res, () => {}); return { ...out, seen }; };
}

describe("自動開荒權益與啟用", () => {
  it("reads the player's own entitlement, opt-in and runs today", async () => {
    const r = await harness()({ method: "GET", query: { teamId, week }, header: () => undefined });
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ status: "ok", entitled: true, enabled: false, runs_today: 0 });
    expect(r.seen[0][1]).toEqual({ actorId: actor, teamId, week });
  });

  it("toggles opt-in only with the request id and the team the player saw", async () => {
    const r = await harness()({ method: "POST", query: {}, body: { requestId: "r1", enabled: true, scope: { teamId, week } }, header: (n: string) => (n === "x-request-id" ? "r1" : undefined) });
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ status: "ok", entitled: true, enabled: true, runs_today: 1 });
    expect(r.seen[0][1]).toMatchObject({ actorId: actor, teamId, week, requestId: "r1", enabled: true });
  });

  it("refuses callers without the Farm launch identity", async () => {
    for (const o of [{ actorId: null }, { appId: "other" }]) {
      const r = await harness(o)({ method: "GET", query: { teamId, week }, header: () => undefined });
      expect(r.code).toBe(403);
      expect(r.seen).toEqual([]);
    }
  });

  it("refuses a mismatched request id, a non-Monday week or extra fields", async () => {
    const bad = [
      { body: { requestId: "r1", enabled: true, scope: { teamId, week } }, header: () => "other" },
      { body: { requestId: "r1", enabled: true, scope: { teamId, week: "2026-12-15" } }, header: () => "r1" },
      { body: { requestId: "r1", enabled: true, scope: { teamId, week }, extra: 1 }, header: () => "r1" },
      { body: { requestId: "r1", enabled: "yes", scope: { teamId, week } }, header: () => "r1" },
    ];
    for (const b of bad) {
      const r = await harness()({ method: "POST", query: {}, ...b });
      expect(r.code).toBe(400);
      expect(r.seen).toEqual([]);
    }
  });

  it("never reports an entitlement of its own", async () => {
    const r = await harness({ read: async () => ({ status: "membership_required" }) })({ method: "GET", query: { teamId, week }, header: () => undefined });
    expect(r.body).toEqual({ status: "membership_required" });
    const broken = await harness({ read: async () => { throw new Error("x"); } })({ method: "GET", query: { teamId, week }, header: () => undefined });
    expect(broken.code).toBe(503);
    expect(broken.body).toEqual({ error: "FARM_AUTO_HUNT_UNAVAILABLE" });
  });
});

it("returns native activation denial and permits a successful revocation-time stop", async () => {
  const invoke = harness({ optIn: async ({ enabled }: { enabled: boolean }) =>
    enabled ? { status: "not_entitled" } : { status: "ok", entitled: false, enabled: false, runs_today: 1 } });
  const send = (enabled: boolean) => invoke({ method: "POST", query: {}, body: {
    requestId: "r1", enabled, scope: { teamId, week },
  }, header: () => "r1" });
  expect(await send(true)).toMatchObject({ code: 200, body: { status: "not_entitled" } });
  expect(await send(false)).toMatchObject({ code: 200, body: { status: "ok", entitled: false, enabled: false, runs_today: 1 } });
});
