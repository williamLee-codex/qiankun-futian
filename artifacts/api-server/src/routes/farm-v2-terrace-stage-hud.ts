import type { RequestHandler } from "express";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Query = (sql: string, params: string[]) => Promise<{ rows: Record<string, unknown>[] }>;
const attestation = `select coalesce((
  select current_database()='farm_v2_terrace_664_stage'
   and inet_server_addr()='127.0.0.1'::inet
   and current_user='farm_v2_runtime' and not r.rolsuper and not r.rolbypassrls
   and p.provolatile='s' and p.prosecdef
   and has_schema_privilege(current_user,n.oid,'USAGE')
   and has_function_privilege(current_user,p.oid,'EXECUTE')
   and not has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('anon',p.oid,'EXECUTE')
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on p.pronamespace=n.oid
  join pg_catalog.pg_roles r on r.rolname=current_user
  where p.oid=to_regprocedure('farm_v2_terrace_read_stage.read_hud(text)')
 ),false) as attested`;

export function createFarmTerraceStageHud(enabled: () => boolean, query: Query): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!enabled()) { res.status(404).json({error:"TERRACE_HUD_DISABLED"}); return; }
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({error:"TERRACE_FARM_IDENTITY_REQUIRED"}); return;
    }
    if (Object.keys(req.query).length || req.body != null) {
      res.status(400).json({error:"INVALID_TERRACE_HUD_REQUEST"}); return;
    }
    try {
      if ((await query(attestation,[])).rows[0]?.attested !== true) {
        res.status(503).json({error:"TERRACE_HUD_SCHEMA_UNVERIFIED"}); return;
      }
      const result = (await query("select farm_v2_terrace_read_stage.read_hud($1) as result", [actor])).rows[0]?.result;
      if (result && typeof result === "object" && !Array.isArray(result)) {
        const v = result as Record<string, unknown>;
        if (v.status === "ready" && Array.isArray(v.teams)) {
          res.json({status:"ready",teams:v.teams}); return;
        }
        if (v.status === "weekly_closed") { res.json({status:v.status}); return; }
        if (v.status === "closed") { res.status(404).json({error:"TERRACE_HUD_DISABLED"}); return; }
        if (v.status === "unverified_identity") { res.status(403).json({error:"TERRACE_FARM_IDENTITY_REQUIRED"}); return; }
      }
    } catch {
      // Database failures must not disclose schema or identity details.
    }
    res.status(503).json({error:"TERRACE_HUD_UNAVAILABLE"});
  };
}
