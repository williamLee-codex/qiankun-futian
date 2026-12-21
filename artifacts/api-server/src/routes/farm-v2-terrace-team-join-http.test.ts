import { afterAll, beforeAll, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { mountFarmTerraceTeamJoin } from "./farm-v2-terrace-team-join";

const actor = "00000000-0000-4000-8000-000000000101";
const teamId = "00000000-0000-4000-8000-000000000201";
const body = { requestId: "join-1", scope: { teamId, week: "2026-12-14" } };
let server: Server; let base = "";
const seen: unknown[] = [];

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  // Stand-in for the Farm launch guard: it is the only source of the player id.
  app.use((req, res, next) => {
    const header = req.header("x-test-actor");
    if (header) { res.locals.authenticatedUserId = header; res.locals.authenticatedAppId = "qiankun-futian"; }
    next();
  });
  const router = express.Router();
  mountFarmTerraceTeamJoin(router, {
    enabled: () => process.env.FARM_V2_TERRACE_TEAM_JOIN_ENABLED === "1",
    run: async command => { seen.push(command); return { status: "ok", seat: 7, notice: "" }; },
  });
  app.use("/api/v1", router);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/v1/farm/v2/terrace/team/join`;
});

afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

const post = (headers: Record<string, string> = {}) => fetch(base, {
  method: "POST",
  headers: { "content-type": "application/json", "x-test-actor": actor, ...headers },
  body: JSON.stringify(body),
});

it("serves the join over HTTP with a no-store receipt", async () => {
  process.env.FARM_V2_TERRACE_TEAM_JOIN_ENABLED = "1";
  const response = await post({ "x-request-id": "join-1" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ status: "ok", seat: 7, notice: "" });
  expect(seen).toEqual([{ actorId: actor, teamId, week: "2026-12-14", requestId: "join-1" }]);
});

it("refuses a caller without the Farm launch identity", async () => {
  process.env.FARM_V2_TERRACE_TEAM_JOIN_ENABLED = "1";
  const response = await post({ "x-request-id": "join-1", "x-test-actor": "" });
  expect(response.status).toBe(403);
});

it("refuses a body and header that disagree, and a non-POST method", async () => {
  process.env.FARM_V2_TERRACE_TEAM_JOIN_ENABLED = "1";
  expect((await post({ "x-request-id": "other" })).status).toBe(400);
  const get = await fetch(base, { headers: { "x-test-actor": actor } });
  expect(get.status).toBe(405);
  expect(get.headers.get("allow")).toBe("POST");
});

it("closes the channel when the deployment flag is off", async () => {
  delete process.env.FARM_V2_TERRACE_TEAM_JOIN_ENABLED;
  const response = await post({ "x-request-id": "join-1" });
  expect(response.status).toBe(404);
});
