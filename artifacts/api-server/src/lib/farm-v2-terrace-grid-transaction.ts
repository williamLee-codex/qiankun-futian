import {createHash} from "node:crypto";
import {SEALED_TERRAIN_SHA256} from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Terrain";
import {verifyFarmTerraceWriteReply,type TerraceGridWriteCommand} from "../routes/farm-v2-terrace-grid-writes";

type Connection={
 query(sql:string,params?:unknown[]):Promise<{rows:Record<string,unknown>[]}>;
 release(destroy?:boolean):void;
};
const unknown=()=>({status:"unconfirmed"} as const);
const sig="farm_v2_terrace.apply_grid_action_v1(uuid,uuid,date,integer,text,text,jsonb,text)";
const attest=`select pg_get_functiondef(p.oid) as definition,
 (session_user=current_user and current_user='farm_v2_runtime'
  and not(r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication)
  and p.provolatile='v' and p.prosecdef and 'search_path=pg_catalog'=any(p.proconfig)
  and has_function_privilege(current_user,p.oid,'EXECUTE')
  and not has_function_privilege('anon',p.oid,'EXECUTE')
  and not has_function_privilege('authenticated',p.oid,'EXECUTE')
  and not has_function_privilege('service_role',p.oid,'EXECUTE')
  and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0)) as ready
 from pg_catalog.pg_proc p join pg_catalog.pg_roles r on r.rolname=current_user
 where p.oid=to_regprocedure($1)`;
const run=`select farm_v2_terrace.apply_grid_action_v1(
 $1::uuid,$2::uuid,$3::date,$4::integer,$5::text,$6::text,$7::jsonb,$8::text
 ) as receipt`;

/** The HTTP adapter never borrows owner/test SQL or sends time, damage or
 * scores. Only the reviewed authority may change assets, mark a replay,
 * choose randomness or consume the shared daily ledger. */
export function createFarmTerraceGridTransaction(connect:()=>Promise<Connection>,env=()=>process.env){
 return async (command:TerraceGridWriteCommand)=>{
  const e=env(),claimed=e.FARM_V2_TERRACE_GRID_WRITE_AUTHORITY_SHA256;
  if(e.FARM_V2_TERRACE_GRID_664_ENABLED!=="1"||e.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED!=="1"||
     !claimed||!/^[0-9a-f]{64}$/.test(claimed)||!["preview","production"].includes(e.VERCEL_ENV??""))return unknown();
  let c:Connection|undefined,active=false,destroy=false,awaitingCommit=false;
  try{
   c=await connect();
   await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
   active=true;
   const source=(await c.query(attest,[sig])).rows;
   if(source.length!==1||source[0].ready!==true||typeof source[0].definition!=="string"||
      createHash("sha256").update(source[0].definition).digest("hex")!==claimed){
    return unknown();
   }
   const rows=(await c.query(run,[command.actorId,command.teamId,command.week,command.layer,command.requestId,
    command.operation,JSON.stringify(command.parameters),SEALED_TERRAIN_SHA256])).rows;
   const receipt=rows.length===1?verifyFarmTerraceWriteReply(rows[0].receipt,command):undefined;
   if(!receipt||receipt.status==="unconfirmed")return unknown();
   // A business refusal must never make a partial mutation durable.
   if(receipt.status!=="ok"){
    await c.query("ROLLBACK");
    active=false;
    return receipt;
   }
   awaitingCommit=true;
   await c.query("COMMIT");
   active=false;
   awaitingCommit=false;
   return receipt;
  }catch{
   // A lost commit reply is uncertain; do not try a second transaction.
   destroy=awaitingCommit||!active;
   return unknown();
  }finally{
   if(c){
    if(active&&!awaitingCommit){
     try{await c.query("ROLLBACK");}catch{destroy=true;}
    }
    c.release(destroy);
   }
  }
 };
}
