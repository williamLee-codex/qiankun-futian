import { createHash } from 'node:crypto';
import type { IRouter, RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";

export const TERRACE_GRID_QUESTS_PATH = "/farm/v2/terrace/grid/quests";
const farmUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const medals = [
  { code: "open-mountain", label: "開山破障", target: 1 },
  { code: "move-mountain", label: "移山撼岳", target: 3 },
  { code: "limitless", label: "天工無極", target: 10 },
] as const;

type SettledRankSource = {
  authority: "eligible_settled_break_championships";
  actorId: string;
  /** Count distinct closed weeks with an eligible, awarded rank-one finish for actorId. */
  wins: number;
};

type QuestsProvider = (actorId: string) => Promise<SettledRankSource | null>;
type Query = (sql:string,values:string[])=>Promise<{rows:Record<string,unknown>[]}>;
const sourceAttestation = `select coalesce((
 select current_user=session_user and current_user='farm_v2_runtime' and not r.rolsuper and not r.rolbypassrls
   and p.provolatile='s' and p.prosecdef and 'search_path=pg_catalog'=any(p.proconfig)
   and has_function_privilege(current_user,p.oid,'EXECUTE')
   and not has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE')
   and not has_schema_privilege(current_user,'farm_v2_terrace_sealed_private','USAGE')
 from pg_catalog.pg_proc p join pg_catalog.pg_roles r on r.rolname=current_user
 where p.oid=to_regprocedure('public.farm_v2_read_break_championships_v1(uuid)')
 ),false) as ready, pg_get_functiondef(to_regprocedure('public.farm_v2_read_break_championships_v1(uuid)')) as definition`;

export function terraceBreakMedalSource(query:Query,env:()=>NodeJS.ProcessEnv=()=>process.env):QuestsProvider{
 return async actor=>{
  if(!farmUuid.test(actor)||env().FARM_V2_TERRACE_BREAK_MEDALS_READ_V1!=="1")return null;
  const expected=env().FARM_V2_TERRACE_BREAK_MEDALS_SHA256;
  if(!expected||! /^[0-9a-f]{64}$/.test(expected))return null;
  const attested=(await query(sourceAttestation,[])).rows;
  if(attested.length!==1||attested[0].ready!==true||typeof attested[0].definition!=='string'||createHash('sha256').update(attested[0].definition).digest('hex')!==expected)return null;
  const {rows}=await query("select public.farm_v2_read_break_championships_v1($1::uuid) as result",[actor]);
  const wins=rows.length===1?eligibleWins(rows[0].result,actor):undefined;
  return wins===undefined?null:{authority:"eligible_settled_break_championships",actorId:actor,wins};
 };
}

/** Capability may advertise only when this caller's actual medal source attests. */
export async function terraceBreakMedalsAvailable(
  env: Readonly<Record<string,string|undefined>>, actor: unknown, source: QuestsProvider,
): Promise<boolean> {
  if (typeof actor !== "string" || actor !== actor.toLowerCase() || !farmUuid.test(actor) ||
      env.FARM_V2_TERRACE_GRID_664_ENABLED !== "1" || env.FARM_V2_TERRACE_BREAK_MEDALS_READ_V1 !== "1" ||
      !/^[a-f0-9]{64}$/.test(env.FARM_V2_TERRACE_BREAK_MEDALS_SHA256 ?? "")) return false;
  try { return eligibleWins(await source(actor),actor) !== undefined; }
  catch { return false; }
}
function eligibleWins(value: unknown, actor: string): number | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const source = value as Partial<SettledRankSource>;
  if (source.authority !== "eligible_settled_break_championships" ||
      source.actorId !== actor ||
      typeof source.wins !== "number" || !Number.isSafeInteger(source.wins) || source.wins < 0) return;
  return source.wins;
}

export function createFarmTerraceGridQuests(deps: {
  enabled: () => boolean;
  readSettledBreakingChampionships: QuestsProvider;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller: unknown = res.locals.authenticatedUserId;
    if (typeof caller !== "string" || !farmUuid.test(caller) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "TERRACE_QUESTS_FARM_IDENTITY_REQUIRED" }); return;
    }
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      res.status(405).json({ error: "TERRACE_QUESTS_METHOD_NOT_ALLOWED" }); return;
    }
    if (hasUnexpectedTerraceQuery(req) || (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length))) {
      res.status(400).json({ error: "TERRACE_QUESTS_INVALID_REQUEST" }); return;
    }
    try {
      if (!deps.enabled()) { res.status(503).json({ error: "TERRACE_QUESTS_UNAVAILABLE" }); return; }
      const actor = caller.toLowerCase();
      const wins = eligibleWins(await deps.readSettledBreakingChampionships(actor), actor);
      if (wins !== undefined) {
        res.json({
          treasure_hunt: [], // Approved treasure hunting is a drop, not a claimable quest.
          medals: medals.map(({ code, label, target }) => ({
            code, label, target, progress: Math.min(wins, target),
            claimed: false, earned: wins >= target,
          })),
        });
        return;
      }
    } catch {
      // Do not expose database details, other actors, or any chest record.
    }
    res.status(503).json({ error: "TERRACE_QUESTS_UNAVAILABLE" });
  };
}

/** Mount after existing Farm launch-session middleware. With no attested provider the route stays closed. */
export function mountFarmTerraceGridQuests(
  router: Pick<IRouter, "get">,
  readSettledBreakingChampionships?: QuestsProvider,
) {
  router.get(TERRACE_GRID_QUESTS_PATH, createFarmTerraceGridQuests({
    enabled: () => readSettledBreakingChampionships !== undefined &&
      process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1",
    readSettledBreakingChampionships: readSettledBreakingChampionships ?? (async () => null),
  }));
}
