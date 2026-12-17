import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import type { IRouter, RequestHandler } from "express";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Query=(sql:string,params:string[])=>Promise<{rows:Record<string,unknown>[]}>;
type Row={rank:number;player:string;team:string;value:number};
const plain=(value:unknown):value is Record<string,unknown>=>Boolean(value && typeof value==="object" && !Array.isArray(value));
const ATTEST=`select coalesce((
  select current_user='farm_v2_runtime' and not r.rolsuper and not r.rolbypassrls
    and p.provolatile='s' and p.prosecdef
    and has_schema_privilege(current_user,n.oid,'USAGE')
    and has_function_privilege(current_user,p.oid,'EXECUTE')
    and not has_function_privilege('anon',p.oid,'EXECUTE')
    and not has_function_privilege('authenticated',p.oid,'EXECUTE')
    and not has_table_privilege(current_user,'farm_v2_terrace.board_team_scores_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege(current_user,'farm_v2_terrace.board_player_team_scores_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege(current_user,'farm_v2_terrace.board_source_epochs_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  join pg_catalog.pg_roles r on r.rolname=current_user
  where p.oid=to_regprocedure('farm_v2_terrace.read_grid_boards_v1(uuid)')
),false) as attested`;

function parseRows(value:unknown):Row[] {
  if(!Array.isArray(value)) throw new Error("INVALID_TERRACE_BOARD_PROJECTION");
  let previous=0;
  return value.map(entry=>{
    if(!plain(entry) || typeof entry.rank!=="number" || !Number.isSafeInteger(entry.rank) ||
      entry.rank<1 || entry.rank<previous || !Number.isSafeInteger(entry.value) ||
      typeof entry.value!=="number" || entry.value<0 || typeof entry.player!=="string" ||
      !entry.player.trim() || typeof entry.team!=="string" || !entry.team.trim()) throw new Error("INVALID_TERRACE_BOARD_PROJECTION");
    previous=entry.rank;
    return {rank:entry.rank,player:entry.player,team:entry.team,value:entry.value};
  });
}

export function createFarmTerraceGridBoards(enabled:()=>boolean,query:Query):RequestHandler {
  return async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    if(!enabled()){res.status(404).json({error:"TERRACE_GRID_BOARDS_DISABLED"});return;}
    const actor:unknown=res.locals.authenticatedUserId;
    if(typeof actor!=="string" || !UUID.test(actor) || res.locals.authenticatedAppId!=="qiankun-futian"){
      res.status(403).json({error:"TERRACE_FARM_IDENTITY_REQUIRED"});return;
    }
    if(hasUnexpectedTerraceQuery(req) || req.body!=null){res.status(400).json({error:"INVALID_TERRACE_GRID_BOARDS_REQUEST"});return;}
    try {
      if((await query(ATTEST,[])).rows[0]?.attested!==true){res.status(503).json({error:"TERRACE_GRID_BOARDS_SCHEMA_UNVERIFIED"});return;}
      const payload=(await query("select farm_v2_terrace.read_grid_boards_v1($1::uuid) as result",[actor])).rows[0]?.result;
      if(!plain(payload)){res.status(503).json({error:"TERRACE_GRID_BOARDS_UNAVAILABLE"});return;}
      const harmony=parseRows(payload.harmony),craft=parseRows(payload.craft),breach=parseRows(payload.breach);
      if(!harmony.length){res.status(503).json({error:"TERRACE_GRID_BOARDS_UNAVAILABLE"});return;}
      res.json({harmony,craft,breach});
    } catch {
      res.status(503).json({error:"TERRACE_GRID_BOARDS_UNAVAILABLE"});
    }
  };
}

/** Mount only after the canonical Farm launch middleware. */
export function mountFarmTerraceGridBoards(router:IRouter, query:Query) {
  router.get("/farm/v2/terrace/grid/boards",createFarmTerraceGridBoards(()=>
    process.env.FARM_V2_TERRACE_GRID_664_ENABLED==="1" &&
    process.env.FARM_V2_TERRACE_GRID_BOARDS_ENABLED==="1",query));
}
