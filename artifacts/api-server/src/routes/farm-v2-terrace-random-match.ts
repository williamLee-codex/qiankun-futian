import type { IRouter, RequestHandler } from "express";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const statuses = new Set(["ok","already_matched","weekly_closed","weekly_team_limit","team_full",
  "authority_unavailable","isolation_required","request_conflict","invalid_input","unconfirmed"]);

export type RandomMatchCommand = { actorId: string; week: string; requestId: string };
export type RandomMatchRun = (command: RandomMatchCommand) => Promise<unknown>;

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function monday(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return Number.isFinite(d.getTime()) && d.getUTCDay() === 1 && d.toISOString().slice(0, 10) === v;
}

/** The player only chooses the week; the seat comes from the authority. */
function canonical(body: unknown, header: unknown, actorId: string): RandomMatchCommand | undefined {
  if (!obj(body) || typeof header !== "string" || !key.test(header)) return;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== "requestId" || keys[1] !== "scope") return;
  if (typeof body.requestId !== "string" || body.requestId !== header) return;
  if (!obj(body.scope)) return;
  const scopeKeys = Object.keys(body.scope);
  if (scopeKeys.length !== 1 || scopeKeys[0] !== "week" || !monday(body.scope.week)) return;
  return { actorId, week: body.scope.week, requestId: header };
}

function receipt(value: unknown) {
  if (!obj(value)) return;
  const keys = Object.keys(value).sort();
  if (keys.length !== 3 || keys[0] !== "notice" || keys[1] !== "seat" || keys[2] !== "status") return;
  if (typeof value.status !== "string" || !statuses.has(value.status)) return;
  if (typeof value.notice !== "string" || value.notice.length > 200) return;
  const seat = value.seat;
  if (value.status === "ok" || value.status === "already_matched") {
    if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 1 || seat > 55) return;
  } else if (seat !== null) return;
  return { status: value.status, seat: seat as number | null, notice: value.notice };
}

/**
 * Mount only after the Farm launch identity guard. The player id comes from the
 * launch session, never from the body; the request id is the anti-replay key and
 * the authority keeps the seat, capacity and rollback rules.
 */
export function createFarmTerraceRandomMatch(enabled: () => boolean, run: RandomMatchRun): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).json({ error: "FARM_TEAM_MATCH_METHOD" }); return; }
    if (!enabled()) { res.status(404).json({ error: "FARM_TEAM_MATCH_DISABLED" }); return; }
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "FARM_TEAM_MATCH_IDENTITY_REQUIRED" }); return;
    }
    const command = canonical(req.body, req.header("x-request-id"), actor.toLowerCase());
    if (Object.keys(req.query).length || !command) { res.status(400).json({ error: "FARM_TEAM_MATCH_INVALID" }); return; }
    try {
      const answer = receipt(await run(command));
      if (answer) { res.json(answer); return; }
    } catch { /* Authority missing or result uncertain; no caller data in errors. */ }
    res.status(503).json({ error: "FARM_TEAM_MATCH_UNAVAILABLE" });
  };
}

export const FARM_TEAM_MATCH_PATH = "/farm/v2/terrace/team/match";

export function mountFarmTerraceRandomMatch(router: Pick<IRouter, "all">, deps: {
  enabled: () => boolean;
  run?: RandomMatchRun;
}) {
  router.all(FARM_TEAM_MATCH_PATH, createFarmTerraceRandomMatch(
    () => deps.enabled() && deps.run !== undefined,
    deps.run ?? (async () => null),
  ));
}
