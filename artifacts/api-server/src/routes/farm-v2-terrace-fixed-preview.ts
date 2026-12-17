import type { RequestHandler } from "express";
import { safeSnapshot } from "./farm-v2-terrace-grid";

const actorId = "27c600af-0d47-402f-bcb8-ad34679a2acc";
const hostPattern = /^farm-v2-integration-release-[a-z0-9-]+\.vercel\.app$/;
const shaPattern = /^[0-9a-f]{40}$/;
const sql = `SELECT farm_v2_terrace_template_preview.read_bound_direct_grid_v1($1::uuid,$2::text,$3::text) AS result`;
type Query = (text: string, params: string[]) => Promise<{ rows: Record<string, unknown>[] }>;

type Binding = Readonly<{ host: string; buildSha: string; branch: string }>;
/** Only for the separately deployed Preview router, after the dedicated
 * Farm launch identity middleware. Never pass the ordinary Farm pool. */
export function createFarmTerraceFixedPreviewRead(binding: Binding, query: Query,
  env: NodeJS.ProcessEnv = process.env): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const unavailable = () => res.status(503).json({ error: "FARM_TERRACE_GRID_NOT_READY" });
    if (env.VERCEL_ENV !== "preview" || env.VERCEL_TARGET_ENV !== "fixed664-qa" ||
      env.FARM_V2_TERRACE_FIXED_PREVIEW_ENABLED !== "1" ||
      env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED === "1" ||
      !hostPattern.test(binding.host) || !shaPattern.test(binding.buildSha) ||
      !binding.branch || env.VERCEL_GIT_COMMIT_REF !== binding.branch ||
      env.VERCEL_GIT_COMMIT_SHA !== binding.buildSha || env.VERCEL_URL !== binding.host ||
      req.headers.host !== binding.host) {
      res.status(404).json({ error: "FARM_TERRACE_GRID_DISABLED" });
      return;
    }
    if (res.locals.authenticatedUserId !== actorId || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "FARM_TERRACE_IDENTITY_REQUIRED" });
      return;
    }
    const length = req.headers["content-length"];
    // Vercel may attach a parsed empty-body placeholder. Require the raw
    // request to be unframed (or explicitly zero length) before accepting one.
    const body: unknown = req.body;
    const emptyParsedBody = body == null || body === "" ||
      (Buffer.isBuffer(body) && body.length === 0) ||
      (typeof body === "object" && body !== null &&
        (Object.getPrototypeOf(body) === Object.prototype || Object.getPrototypeOf(body) === null) &&
        Reflect.ownKeys(body).length === 0);
    if (req.originalUrl.includes("?") || Object.keys(req.query).length ||
      req.headers["transfer-encoding"] !== undefined || (length !== undefined && length !== "0") ||
      !emptyParsedBody) {
      res.status(400).json({ error: "INVALID_FARM_TERRACE_GRID_REQUEST" });
      return;
    }
    try {
      const result = (await query(sql, [actorId, binding.host, binding.buildSha])).rows[0]?.result;
      if (result && typeof result === "object" && "status" in result) {
        if (result.status === "not_member") { res.status(403).json({ error: "FARM_TERRACE_MEMBERSHIP_REQUIRED" }); return; }
        if (result.status === "team_selection_required") { res.status(409).json({ error: "FARM_TERRACE_TEAM_SELECTION_REQUIRED" }); return; }
        if (result.status === "weekly_closed") { res.status(409).json({ error: "FARM_TERRACE_WEEKLY_CLOSED" }); return; }
        if (result.status === "ok" && safeSnapshot(result, actorId)) { res.json(result); return; }
      }
    } catch { /* Do not leak private deployment, role or database metadata. */ }
    unavailable();
  };
}
