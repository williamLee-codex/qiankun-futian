import type { Request } from "express";

/** The Vercel catch-all may append its path capture. It never selects a route or actor. */
export function hasUnexpectedTerraceQuery(req: Pick<Request, "path" | "query">): boolean {
  const keys = Object.keys(req.query);
  if (keys.length === 0) return false;
  if (keys.length !== 1 || keys[0] !== "path" || typeof req.query.path !== "string") return true;
  const route = req.path.replace(/^\/(?:api\/)?/, "");
  return !route.startsWith("farm/v2/terrace/") || req.query.path !== route;
}
