import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

// No player, target, plan, or timestamp is accepted from a cron caller.
// Verified Taipei schedule: Mon 08:00 (UTC 0 0 * * 1), Tue-Sun 05:00 (UTC 0 21 * * 1-6).
// This registration candidate must not be promoted until the native strike,
// durable entitlement, positive interaction plan and private scheduler authority
// are all verified. Registration alone never enables this independently gated handler.
export const TERRACE_AUTO_SWEEP_SQL = "select farm_v2_terrace.invoke_scheduled_auto_hunts_v1() as result";
type Env = Record<string, string | undefined>;
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function createFarmTerraceAutoSweep(run: () => Promise<unknown>, env: Env = process.env): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (env.FARM_V2_TERRACE_AUTO_HUNT_ENABLED !== "1" || env.FARM_V2_TERRACE_AUTO_SWEEP_ENABLED !== "1" || env.FARM_V2_TERRACE_NATIVE_AUTO_RELEASED !== "1") {
      res.status(404).json({ error: "FARM_TERRACE_AUTO_SWEEP_DISABLED" });
      return;
    }
    const supplied = Buffer.from(req.header("authorization")?.match(/^Bearer ([^\s]{1,256})$/i)?.[1] ?? "");
    const expected = Buffer.from(env.CRON_SECRET ?? "");
    if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.status(403).json({ error: "FARM_TERRACE_AUTO_SWEEP_FORBIDDEN" });
      return;
    }
    if (req.method !== "GET" || hasUnexpectedTerraceQuery(req) || (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length !== 0))) {
      res.status(400).json({ error: "FARM_TERRACE_AUTO_SWEEP_INVALID_REQUEST" });
      return;
    }
    try {
      const result = await run();
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("invalid result");
      const { status, ran, skipped } = result as Record<string, unknown>;
      const inactive = status === "not_due" || status === "disabled";
      if ((status !== "ok" && !inactive) || !isCount(ran) || !isCount(skipped) ||
          (inactive && (ran !== 0 || skipped !== 0))) throw new Error("invalid authority result");
      res.status(200).json({ status, ran, skipped });
    } catch {
      res.status(503).json({ error: "FARM_TERRACE_AUTO_SWEEP_AUTHORITY_UNAVAILABLE" });
    }
  };
}
