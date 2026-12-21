import type { IRouter, RequestHandler } from "express";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const statuses = new Set(["ok","invalid_input","stale_week","membership_required","not_entitled","authority_unavailable","unconfirmed"]);
const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function monday(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return Number.isFinite(d.getTime()) && d.getUTCDay() === 1 && d.toISOString().slice(0, 10) === v;
}

export type AutoHuntScope = { actorId: string; teamId: string; week: string };
export type AutoHuntRead = (scope: AutoHuntScope) => Promise<unknown>;
export type AutoHuntOptIn = (scope: AutoHuntScope & { requestId: string; enabled: boolean }) => Promise<unknown>;

/** The status the player may see. Nothing here decides an entitlement or a quota. */
function statusReceipt(value: unknown) {
  if (!obj(value)) return;
  if (typeof value.status !== "string" || !statuses.has(value.status)) return;
  if (value.status !== "ok") return { status: value.status };
  if (typeof value.entitled !== "boolean" || typeof value.enabled !== "boolean") return;
  const runs = value.runs_today;
  if (typeof runs !== "number" || !Number.isInteger(runs) || runs < 0) return;
  return { status: "ok", entitled: value.entitled, enabled: value.enabled, runs_today: runs };
}

function scopeOf(query: Record<string, unknown>, actorId: string): AutoHuntScope | undefined {
  const keys = Object.keys(query).sort();
  if (keys.length !== 2 || keys[0] !== "teamId" || keys[1] !== "week") return;
  const teamId = query.teamId, week = query.week;
  if (typeof teamId !== "string" || !uuid.test(teamId) || !monday(week)) return;
  return { actorId, teamId: teamId.toLowerCase(), week: week as string };
}

function optInOf(body: unknown, header: unknown, actorId: string) {
  if (!obj(body) || typeof header !== "string" || !key.test(header)) return;
  const keys = Object.keys(body).sort();
  if (keys.length !== 3 || keys[0] !== "enabled" || keys[1] !== "requestId" || keys[2] !== "scope") return;
  if (typeof body.requestId !== "string" || body.requestId !== header) return;
  if (typeof body.enabled !== "boolean" || !obj(body.scope)) return;
  const scopeKeys = Object.keys(body.scope).sort();
  if (scopeKeys.length !== 2 || scopeKeys[0] !== "teamId" || scopeKeys[1] !== "week") return;
  const teamId = body.scope.teamId, week = body.scope.week;
  if (typeof teamId !== "string" || !uuid.test(teamId) || !monday(week)) return;
  return { actorId, teamId: teamId.toLowerCase(), week: week as string, requestId: header, enabled: body.enabled };
}

function identity(res: { locals: Record<string, unknown> }): string | undefined {
  const actor = res.locals.authenticatedUserId;
  if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") return;
  return actor.toLowerCase();
}

/**
 * The player's own auto-hit state. The entitlement and the daily quota stay with
 * auto_hit_entitlement and auto_hit_run_at; this route only reads and toggles the
 * player's opt-in for a team the player already belongs to.
 */
export function createFarmTerraceAutoHunt(
  enabled: () => boolean,
  read: AutoHuntRead | undefined,
  optIn: AutoHuntOptIn | undefined,
): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (req.method !== "GET" && req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      res.status(405).json({ error: "FARM_AUTO_HUNT_METHOD" }); return;
    }
    if (!enabled()) { res.status(404).json({ error: "FARM_AUTO_HUNT_DISABLED" }); return; }
    const actorId = identity(res);
    if (!actorId) { res.status(403).json({ error: "FARM_AUTO_HUNT_IDENTITY_REQUIRED" }); return; }
    try {
      if (req.method === "GET") {
        const scope = scopeOf(req.query as Record<string, unknown>, actorId);
        if (!scope || !read) { res.status(400).json({ error: "FARM_AUTO_HUNT_INVALID" }); return; }
        const answer = statusReceipt(await read(scope));
        if (answer) { res.json(answer); return; }
      } else {
        const command = optInOf(req.body, req.header("x-request-id"), actorId);
        if (!command || !optIn) { res.status(400).json({ error: "FARM_AUTO_HUNT_INVALID" }); return; }
        const answer = statusReceipt(await optIn(command));
        if (answer) { res.json(answer); return; }
      }
    } catch { /* Authority missing or result uncertain; no caller data in errors. */ }
    res.status(503).json({ error: "FARM_AUTO_HUNT_UNAVAILABLE" });
  };
}

export const FARM_AUTO_HUNT_PATH = "/farm/v2/terrace/team/auto";

export function mountFarmTerraceAutoHunt(router: Pick<IRouter, "all">, deps: {
  enabled: () => boolean;
  read?: AutoHuntRead;
  optIn?: AutoHuntOptIn;
}) {
  router.all(FARM_AUTO_HUNT_PATH, createFarmTerraceAutoHunt(
    () => deps.enabled() && deps.read !== undefined && deps.optIn !== undefined,
    deps.read,
    deps.optIn,
  ));
}
