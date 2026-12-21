import { expect, it, vi } from "vitest";
import { createFarmTerraceTeamJoin } from "./farm-v2-terrace-team-join";

const actor = "00000000-0000-4000-8000-000000000101";
const teamId = "00000000-0000-4000-8000-000000000201";
const body = { requestId: "join-1", scope: { teamId, week: "2026-12-14" } };
const ok = { status: "ok", seat: 7, notice: "" };

type Handler = ReturnType<typeof createFarmTerraceTeamJoin>;
const call = async (handler: Handler, payload: unknown = body, requestId = "join-1",
  app = "qiankun-futian", method = "POST") => {
  const req = { method, body: payload, query: {}, header: (name: string) => name === "x-request-id" ? requestId : undefined };
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
    locals: { authenticatedUserId: actor, authenticatedAppId: app } };
  await handler(req as never, res as never, vi.fn());
  return { status: res.status.mock.calls[0]?.[0] ?? 200, data: res.json.mock.calls[0]?.[0] };
};

it("binds the launch identity and the exact team/week/request id", async () => {
  const run = vi.fn(async () => ok);
  const handler = createFarmTerraceTeamJoin(() => true, run);
  expect(await call(handler)).toEqual({ status: 200, data: ok });
  expect(run).toHaveBeenCalledExactlyOnceWith({ actorId: actor, teamId, week: "2026-12-14", requestId: "join-1" });
});

it("never takes a player id from the body and refuses an unbound request id", async () => {
  const run = vi.fn(async () => ok);
  const handler = createFarmTerraceTeamJoin(() => true, run);
  expect((await call(handler, { ...body, actorId: "00000000-0000-4000-8000-000000000999" })).status).toBe(400);
  expect((await call(handler, { ...body, requestId: "other" })).status).toBe(400);
  expect((await call(handler, body, "different")).status).toBe(400);
  expect((await call(handler, body, "join-1", "not-farm")).status).toBe(403);
  expect((await call(handler, body, "join-1", "qiankun-futian", "GET")).status).toBe(405);
  expect(run).not.toHaveBeenCalled();
});

it("accepts only a Monday week and a uuid team", async () => {
  const run = vi.fn(async () => ok);
  const handler = createFarmTerraceTeamJoin(() => true, run);
  expect((await call(handler, { ...body, scope: { teamId, week: "2026-12-15" } })).status).toBe(400);
  expect((await call(handler, { ...body, scope: { teamId: "team-1", week: "2026-12-14" } })).status).toBe(400);
  expect((await call(handler, { ...body, scope: { teamId, week: "2026-12-14", layer: 3 } })).status).toBe(400);
  expect((await call(handler, { ...body, layer: 3 })).status).toBe(400);
  expect(run).not.toHaveBeenCalled();
});

it("projects only the three fields the screen shows", async () => {
  const handler = createFarmTerraceTeamJoin(() => true, async () => ({ ...ok, wallet: 9999, marks: 12 }));
  expect(await call(handler)).toEqual({ status: 503, data: { error: "FARM_TEAM_JOIN_UNAVAILABLE" } });
  const limited = createFarmTerraceTeamJoin(() => true, async () => ({ status: "weekly_team_limit", seat: null, notice: "" }));
  expect(await call(limited)).toEqual({ status: 200, data: { status: "weekly_team_limit", seat: null, notice: "" } });
  const badSeat = createFarmTerraceTeamJoin(() => true, async () => ({ status: "ok", seat: null, notice: "" }));
  expect((await call(badSeat)).status).toBe(503);
  const badStatus = createFarmTerraceTeamJoin(() => true, async () => ({ status: "credited", seat: 1, notice: "" }));
  expect((await call(badStatus)).status).toBe(503);
});

it("closes when disabled or when the authority is missing or throws", async () => {
  const run = vi.fn(async () => ok);
  expect((await call(createFarmTerraceTeamJoin(() => false, run))).status).toBe(404);
  expect((await call(createFarmTerraceTeamJoin(() => true, async () => { throw new Error("TERRACE_TEAM_JOIN_SYNTHETIC_ONLY"); }))).status).toBe(503);
  expect((await call(createFarmTerraceTeamJoin(() => true, async () => null))).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});

it("does not echo the request id or the team into the receipt", async () => {
  const handler = createFarmTerraceTeamJoin(() => true, async () => ok);
  const { data } = await call(handler);
  expect(JSON.stringify(data)).not.toContain("join-1");
  expect(JSON.stringify(data)).not.toContain(teamId);
});
