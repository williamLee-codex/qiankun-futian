import { createHash } from "node:crypto";
import type { RankRead } from "./farm-v2-rank-read";

type Conn = {
  query: (sql: string, params?: (string | null)[]) => Promise<{rows: Record<string, unknown>[]}>;
  release: (destroy?: boolean) => void;
};
type Env = Record<string,string|undefined>;
const signatures = ["public.farm_v2_rank_read_board(uuid,text,text,text)","public.farm_v2_rank_read_peak(uuid,text,bigint)"];
const selectOnly = [
  "SELECT public.farm_v2_rank_read_board($1::uuid,$2::text,$3::text,$4::text) AS result",
  "SELECT public.farm_v2_rank_read_peak($1::uuid,$2::text,$3::bigint) AS result",
];
const attest = `SELECT pg_get_functiondef(p.oid) AS definition,
  (current_user = 'farm_v2_runtime' AND NOT r.rolsuper AND NOT r.rolbypassrls
   AND p.provolatile='s' AND p.prosecdef
   AND 'search_path=pg_catalog'=ANY(p.proconfig)
   AND NOT has_schema_privilege(current_user,'farm_v2_rank','USAGE')
   AND has_function_privilege(current_user,p.oid,'EXECUTE')
   AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
   AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
   AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')) AS allowed
 FROM pg_proc p JOIN pg_roles r ON r.rolname=current_user
 WHERE p.oid=to_regprocedure($1)`;
export function rankReadProductionAllowed(env: Env) {
  return env.VERCEL_ENV === "production" && env.FARM_V2_RANK_READ_PRODUCTION === "1";
}
export class FarmRankReadNotReady extends Error {}

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new FarmRankReadNotReady();
  return value as Record<string, unknown>;
}
function fields(value: unknown, keys: string[]) {
  const row=record(value);
  return Object.fromEntries(keys.map(key=>{
    const field=row[key];
    if (field!==null && !["string","boolean","number"].includes(typeof field)) throw new FarmRankReadNotReady();
    return [key,field];
  }));
}
function array(value: unknown) {
  if (!Array.isArray(value)) throw new FarmRankReadNotReady();
  return value;
}
const cycle=["key","startsAt","endsAt"];
function publicProjection(value: unknown, index: number) {
  if(value===null)return null;
  const row=record(value);
  if(index===0)return {
    ...fields(row,["kind","board","scale"]),
    period:row.period===null?null:fields(row.period,[...cycle,"settled"]),
    history:array(row.history).map(x=>fields(x,cycle)),
    slots:array(row.slots).map(x=>fields(x,["place","minimum","score","vacant","mine"])),
    personal:fields(row.personal,["place","score","toMinimum","toPrevious","toFirst","remainingSeconds"]),
  };
  return {
    ...fields(row,["achievement","label","next"]),
    entries:array(row.entries).map(x=>fields(x,["place","mine"])),
    mine:row.mine===null?null:fields(row.mine,["place","earnedAt"]),
  };
}
export function createFarmV2RankProductionRead(connect:()=>Promise<Conn>, preview:RankRead, env:()=>Env=()=>process.env):RankRead {
  return async (query, values) => {
    const settings=env();
    if(settings.VERCEL_ENV==="preview")return preview(query,values);
    const index=selectOnly.indexOf(query);
    const pins=[settings.FARM_V2_RANK_BOARD_0026_SHA256,settings.FARM_V2_RANK_PEAK_0026_SHA256];
    if(!rankReadProductionAllowed(settings) || index<0 || pins.some(x=>!x || !/^[0-9a-f]{64}$/.test(x))) throw new FarmRankReadNotReady();
    let c:Conn|undefined;
    let destroy=false;
    try {
      c=await connect();
      await c.query("BEGIN READ ONLY");
      await c.query("SET LOCAL search_path=pg_catalog");
      for(const [i,sig] of signatures.entries()){
        const row=(await c.query(attest,[sig])).rows[0];
        if(row?.allowed!==true || typeof row.definition!=="string" ||
           createHash("sha256").update(row.definition).digest("hex")!==pins[i]) throw new FarmRankReadNotReady();
      }
      return publicProjection((await c.query(query,[...values])).rows[0]?.result,index);
    } catch {
      throw new FarmRankReadNotReady();
    } finally {
      if(c){
        try{await c.query("ROLLBACK");}catch{destroy=true;}
        c.release(destroy);
      }
    }
  };
}
