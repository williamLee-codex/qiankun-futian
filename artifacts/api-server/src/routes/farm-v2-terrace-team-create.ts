import type { IRouter, RequestHandler } from "express";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const statuses = new Set(["ok","already_created","weekly_closed","weekly_team_limit","request_conflict","invalid_input","unconfirmed"]);
const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type TeamCreateCommand = { actorId: string; teamId: string; requestId: string };
export type TeamCreateRun = (command: TeamCreateCommand) => Promise<unknown>;

/** The player picks only a team id; the seat, the week and the 88 coins are the authority's. */
function canonical(body: unknown, header: unknown, actorId: string): TeamCreateCommand | undefined {
  if (!obj(body) || typeof header !== "string" || !key.test(header)) return;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== "requestId" || keys[1] !== "teamId") return;
  if (typeof body.requestId !== "string" || body.requestId !== header) return;
  if (typeof body.teamId !== "string" || !uuid.test(body.teamId)) return;
  return { actorId, teamId: body.teamId.toLowerCase(), requestId: header };
}

function receipt(value: unknown) {
  if (!obj(value)) return;
  if (typeof value.status !== "string" || !statuses.has(value.status)) return;
  if (value.status !== "ok" && value.status !== "already_created") return { status: value.status };
  const seat = value.seat;
  if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 1 || seat > 55) return;
  const teamId = value.team_id;
  if (typeof teamId !== "string" || !uuid.test(teamId)) return;
  const coins = value.coins_left;
  if (coins !== undefined && (typeof coins !== "number" || !Number.isInteger(coins) || coins < 0)) return;
  const amount = value.amount;
  if (amount !== undefined && (amount !== 88)) return;
  const week = value.week;
  if (week !== undefined && (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week))) return;
  return { status: value.status, team_id: teamId.toLowerCase(), seat, amount, week, coins_left: coins };
}

export function createFarmTerraceTeamCreate(enabled: () => boolean, run: TeamCreateRun): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).json({ error: "FARM_TEAM_CREATE_METHOD" }); return; }
    if (!enabled()) { res.status(404).json({ error: "FARM_TEAM_CREATE_DISABLED" }); return; }
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "FARM_TEAM_CREATE_IDENTITY_REQUIRED" }); return;
    }
    const command = canonical(req.body, req.header("x-request-id"), actor.toLowerCase());
    if (Object.keys(req.query).length || !command) { res.status(400).json({ error: "FARM_TEAM_CREATE_INVALID" }); return; }
    try {
      const answer = receipt(await run(command));
      if (answer) { res.json(answer); return; }
    } catch { /* Authority missing or result uncertain; no caller data in errors. */ }
    res.status(503).json({ error: "FARM_TEAM_CREATE_UNAVAILABLE" });
  };
}

export const FARM_TEAM_CREATE_PATH = "/farm/v2/terrace/team/create";

export function mountFarmTerraceTeamCreate(router: Pick<IRouter, "all">, deps: {
  enabled: () => boolean;
  run?: TeamCreateRun;
}) {
  router.all(FARM_TEAM_CREATE_PATH, createFarmTerraceTeamCreate(
    () => deps.enabled() && deps.run !== undefined,
    deps.run ?? (async () => null),
  ));
}
