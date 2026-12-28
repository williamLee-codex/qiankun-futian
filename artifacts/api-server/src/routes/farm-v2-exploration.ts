import type { IRouter, Request, Response } from "express";

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const requestUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actorUUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const guide = /^ch(?:1-guide-(?:0[1-9]|1[0-9]|20)|2-guide-(?:0[1-9]|1[0-9]|2[0-8]))$/;
const chest = /^ch[12]-chest-0[1-6]$/;
const grades = new Set(["yellow", "mystic", "earth"]);
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
function actor(res: Response): string | undefined {
  res.setHeader("Cache-Control", "private, no-store");
  const user = res.locals.authenticatedUserId;
  return typeof user === "string" && actorUUID.test(user) && res.locals.authenticatedAppId === "qiankun-futian" ? user : undefined;
}
function request(req: Request, keys: string[]) {
  const body: unknown = req.body;
  return object(body) && Object.keys(body).length === keys.length && keys.every(key => Object.hasOwn(body,key)) &&
    typeof body.requestId === "string" && requestUUID.test(body.requestId) && req.header("x-request-id") === body.requestId ? body : undefined;
}
export function mountFarmV2Exploration(router: IRouter, query: Query) {
  async function call(res: Response, method: "read"|"collect"|"claim"|"choose", params: unknown[]) {
    const routine = {read:"read($1)",collect:"collect($1,$2,$3::uuid)",claim:"claim($1,$2,$3::uuid)",choose:"choose($1,$2,$3::int,$4::uuid)"}[method];
    try {
      const reply = (await query("select farm_v2_exploration."+routine+" as result",params)).rows[0]?.result;
      if (!object(reply) || typeof reply.status !== "string") return res.status(503).json({status:"unavailable"});
      const ok = new Set(["ready","collected","claimed","already_claimed","redeemed","already_redeemed"]);
      if (ok.has(reply.status)) return res.json(reply);
      if (reply.status === "unverified_identity") return res.status(403).json(reply);
      if (reply.status.startsWith("invalid_")) return res.status(400).json(reply);
      return res.status(409).json(reply);
    } catch { return res.status(503).json({status:"unavailable"}); }
  }
  router.get("/farm/v2/exploration", async (_req,res) => {
    const u=actor(res); if(!u)return res.status(403).json({status:"unverified_identity"});
    return call(res,"read",[u]);
  });
  router.post("/farm/v2/exploration/collect", async (req,res) => {
    const u=actor(res); if(!u)return res.status(403).json({status:"unverified_identity"});
    const b=request(req,["guideId","requestId"]);
    if(!b || typeof b.guideId!=="string" || !guide.test(b.guideId))return res.status(400).json({status:"invalid_guide"});
    return call(res,"collect",[u,b.guideId,b.requestId]);
  });
  router.post("/farm/v2/exploration/claim", async (req,res) => {
    const u=actor(res); if(!u)return res.status(403).json({status:"unverified_identity"});
    const b=request(req,["chestId","requestId"]);
    if(!b || typeof b.chestId!=="string" || !chest.test(b.chestId))return res.status(400).json({status:"invalid_chest"});
    return call(res,"claim",[u,b.chestId,b.requestId]);
  });
  router.post("/farm/v2/consumables/choice-pot", async (req,res) => {
    const u=actor(res); if(!u)return res.status(403).json({status:"unverified_identity"});
    const b=request(req,["grade","species","requestId"]);
    if(!b || typeof b.grade!=="string" || !grades.has(b.grade) || typeof b.species!=="number" || !Number.isSafeInteger(b.species) || b.species<1 || b.species>6)return res.status(400).json({status:"invalid_choice"});
    return call(res,"choose",[u,b.grade,b.species,b.requestId]);
  });
}
