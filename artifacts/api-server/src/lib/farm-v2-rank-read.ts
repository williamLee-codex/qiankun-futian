import type { IRouter, RequestHandler } from "express";
import { FarmRankReadNotReady, rankReadProductionAllowed } from "./farm-v2-rank-production-read";

// Reconstructed from the verified 0051 bundle. Production reads require separately attested original 0026 SQL.
const boards: readonly string[] = ["harvest", "income", "spirit_plant", "aura", "social", "merit", "collection", "practice", "total"];
const achievements: readonly string[] = ["farm_complete", "divine_plants", "aura_complete", "all_beasts", "all_formations", "collection_complete", "heaven_complete"];
const identity = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const cycleKey = /^[A-Za-z0-9_-]{1,50}$/;

export type RankRead = (sql: string, values: readonly (string | null)[]) => Promise<unknown>;
type RankInput = { kind: "week" | "season"; board: string; cycle: string | null };
type PeakInput = { achievement: string; after: string };
type Query = Record<string, string | string[] | undefined>;
type ReadEnvironment = Record<string, string | undefined>;

export function rankReadPreviewAllowed(env: ReadEnvironment) {
  return env.VERCEL_ENV === "preview" && env.FARM_V2_RANK_READ_PREVIEW === "1";
}

export function farmRankUrlQuery(originalUrl: string): Query {
  const query: Query = Object.create(null);
  const q = originalUrl.indexOf("?");
  if (q === -1) return query;
  for (const [key, value] of new URLSearchParams(originalUrl.slice(q + 1))) {
    const prior = query[key];
    query[key] = prior === undefined ? value : Array.isArray(prior) ? [...prior, value] : [prior, value];
  }
  // The Farm deployment forwards /api/:path* to /api/index. Accept one
  // matching routing capture, never use it to select the route or identity.
  // Leave duplicate, mismatched, or other unexpected keys for strict rejection.
  const pathname = originalUrl.slice(0, q);
  if (pathname.startsWith("/api/farm/v2/rankings/") && query.path === pathname.slice("/api/".length)) {
    delete query.path;
  }
  return query;
}

export function parseFarmV2RankRead(kind: unknown, board: unknown, query: Query): RankInput | null {
  if ((kind !== "week" && kind !== "season") || typeof board !== "string" || !boards.includes(board)
    || (kind === "week" && board === "practice") || Object.keys(query).some(k => k !== "cycle")) return null;
  if (query.cycle !== undefined && (typeof query.cycle !== "string" || !cycleKey.test(query.cycle))) return null;
  return { kind, board, cycle: query.cycle ?? null };
}

export function parseFarmV2PeakRead(achievement: unknown, query: Query): PeakInput | null {
  if (typeof achievement !== "string" || !achievements.includes(achievement)
    || Object.keys(query).some(k => k !== "after")) return null;
  const after = query.after === undefined ? "0" : query.after;
  if (typeof after !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(after)
    || BigInt(after) > 9223372036854775807n) return null;
  return { achievement, after };
}

const notFound = () => ({ status: 404, body: { error: "FARM_RANK_NOT_FOUND" } });

async function runProjection(viewer: unknown, sql: string, values: readonly (string | null)[], read: RankRead) {
  if (typeof viewer !== "string" || !identity.test(viewer)) {
    return { status: 401, body: { error: "INVALID_FARM_RANK_IDENTITY" } };
  }
  const result = await read(sql, [viewer, ...values]);
  if (result === null) return notFound();
  if (typeof result !== "object" || Array.isArray(result)) {
    throw new Error("FARM_RANK_READ_PROJECTION_UNAVAILABLE");
  }
  return { status: 200, body: result };
}

export function runFarmV2RankRead(viewer: unknown, input: RankInput, read: RankRead) {
  return runProjection(viewer,
    "SELECT public.farm_v2_rank_read_board($1::uuid,$2::text,$3::text,$4::text) AS result",
    [input.kind, input.board, input.cycle], read);
}

export function runFarmV2PeakRead(viewer: unknown, input: PeakInput, read: RankRead) {
  return runProjection(viewer,
    "SELECT public.farm_v2_rank_read_peak($1::uuid,$2::text,$3::bigint) AS result",
    [input.achievement, input.after], read);
}

// Preserve original ordering: gate before launch auth, reads registered only after launch auth.
export function gateFarmV2RankRead(env: () => ReadEnvironment = () => process.env): RequestHandler {
  return (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    const settings=env();
    if (!rankReadPreviewAllowed(settings) && !rankReadProductionAllowed(settings)) {
      res.status(404).json({ error: "FARM_RANK_READ_DISABLED" });
      return;
    }
    next();
  };
}

export function registerFarmV2RankReadRoutes(router: IRouter, read: RankRead) {
  router.get("/farm/v2/rankings/peak/:achievement", async (req, res, next) => {
    try {
      const input = parseFarmV2PeakRead(req.params.achievement, farmRankUrlQuery(req.originalUrl));
      const outcome = input ? await runFarmV2PeakRead(res.locals.authenticatedUserId, input, read) : notFound();
      res.status(outcome.status).json(outcome.body);
    } catch (error) {
      if(error instanceof FarmRankReadNotReady) res.status(503).json({error:"FARM_RANK_READ_UNAVAILABLE"});
      else next(error);
    }
  });
  router.get("/farm/v2/rankings/:kind/:board", async (req, res, next) => {
    try {
      const input = parseFarmV2RankRead(req.params.kind, req.params.board, farmRankUrlQuery(req.originalUrl));
      const outcome = input ? await runFarmV2RankRead(res.locals.authenticatedUserId, input, read) : notFound();
      res.status(outcome.status).json(outcome.body);
    } catch (error) {
      if(error instanceof FarmRankReadNotReady) res.status(503).json({error:"FARM_RANK_READ_UNAVAILABLE"});
      else next(error);
    }
  });
}
