// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createFarmTerraceTeamCreate } from "./farm-v2-terrace-team-create";

const actor = "11111111-2222-3333-4444-555555555555";
const teamId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const body = { requestId: "r1", teamId };
const paid = { team_id: teamId, seat: 1, week: "2026-12-21", amount: 88, transaction: "receipt-1" };

function harness(answer: unknown = { status: "ok", ...paid, coins: 412 }, enabled = true) {
  const seen: unknown[] = [];
  const handler = createFarmTerraceTeamCreate(() => enabled, async (c) => { seen.push(c); return answer; });
  const out: any = { code: 200 };
  const res: any = {
    locals: { authenticatedUserId: actor, authenticatedAppId: "qiankun-futian" },
    setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; },
  };
  const invoke = handler as unknown as (a: unknown, b: unknown, c: unknown) => Promise<void>;
  return async (req: any) => { await invoke(req, res, () => {}); return { ...out, seen }; };
}

describe("建隊路由", () => {
  it("creates for the launch identity and returns the seat and the coins left", async () => {
    const r = await harness()({ method: "POST", query: {}, body, header: (n: string) => (n === "x-request-id" ? "r1" : undefined) });
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ status: "ok", ...paid, coins_left: 412 });
    expect(r.seen[0]).toEqual({ actorId: actor, teamId, requestId: "r1" });
  });

  it("reports a replay as already created instead of charging twice", async () => {
    const r = await harness({ status: "already_created", ...paid })({ method: "POST", query: {}, body, header: () => "r1" });
    expect(r.body).toEqual({ status: "already_created", ...paid, coins_left: undefined });
  });

  it("refuses a caller without the Farm launch identity", async () => {
    const handler = createFarmTerraceTeamCreate(() => true, async () => ({ status: "ok", team_id: teamId, seat: 1 }));
    const out: any = {};
    const res: any = { locals: { authenticatedUserId: null, authenticatedAppId: "qiankun-futian" }, setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; } };
    await (handler as unknown as (a: unknown, b: unknown, c: unknown) => Promise<void>)({ method: "POST", query: {}, body, header: () => "r1" }, res, () => {});
    expect(out.code).toBe(403);
  });

  it("refuses a mismatched request id, a non-uuid team or extra fields before charging", async () => {
    const bad = [
      { body, header: () => "other" },
      { body: { requestId: "r1", teamId: "nope" }, header: () => "r1" },
      { body: { ...body, extra: 1 }, header: () => "r1" },
      { body, header: () => undefined },
    ];
    for (const b of bad) {
      const r = await harness()({ method: "POST", query: {}, ...b });
      expect(r.code).toBe(400);
      expect(r.seen).toEqual([]);
    }
  });

  it("turns a failed or unconfirmed charge into 503, never a created team", async () => {
    const throwing = createFarmTerraceTeamCreate(() => true, async () => { throw new Error("boom"); });
    const out: any = {};
    const res: any = { locals: { authenticatedUserId: actor, authenticatedAppId: "qiankun-futian" }, setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; } };
    await (throwing as unknown as (a: unknown, b: unknown, c: unknown) => Promise<void>)({ method: "POST", query: {}, body, header: () => "r1" }, res, () => {});
    expect(out.code).toBe(503);
    expect(out.body).toEqual({ error: "FARM_TEAM_CREATE_UNAVAILABLE" });
    const bad = await harness({ status: "ok", team_id: teamId, seat: 99 })({ method: "POST", query: {}, body, header: () => "r1" });
    expect(bad.code).toBe(503);
  });

  it("rejects incomplete, wrong-team or wrong-price payment receipts", async () => {
    for (const bad of [
      { ...paid, team_id: actor }, { ...paid, amount: 87 }, { ...paid, transaction: undefined },
    ]) {
      const r = await harness({ status: "ok", ...bad })({ method: "POST", query: {}, body, header: () => "r1" });
      expect(r.code).toBe(503);
    }
  });

  it("stays closed when the switch is off", async () => {
    const r = await harness(undefined, false)({ method: "POST", query: {}, body, header: () => "r1" });
    expect(r.code).toBe(404);
    expect(r.seen).toEqual([]);
  });
});
