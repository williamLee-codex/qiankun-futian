import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import {createHash} from "node:crypto";
import type {IRouter,RequestHandler} from "express";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rewardCodes=new Set(["T01","T02","T03","T04","T05","T06","T07","T08","T09","T10","T11","T12",
  "vermilion_fruit","bodhi_fruit","creation_fruit","spirit_sand","celestial_jade_marrow"]);
type Command={tier:"F"|"L"|"X";mode:"one"|"all";id:string};
type Row=Record<string,unknown>;
function row(input:unknown):Row {
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("CHEST_FORMAT");
  return input as Row;
}
function requestBody(input:unknown):Command {
  const value=row(input);
  if(Object.keys(value).length!==3 || !Object.hasOwn(value,"tier") || !Object.hasOwn(value,"mode") || !Object.hasOwn(value,"id"))
    throw Error("CHEST_INPUT");
  const {tier,mode,id}=value;
  if((tier!=="F"&&tier!=="L"&&tier!=="X")||(mode!=="one"&&mode!=="all")||typeof id!=="string"||!uuid.test(id))
    throw Error("CHEST_INPUT");
  return {tier,mode,id:id.toLowerCase()};
}
function counts(input:unknown) {
  const result=row(input);
  if(result.status!=="ok")throw Error("CHEST_FORMAT");
  const source=row(result.sealed);
  const count=(key:string)=>{
    const value=Object.hasOwn(source,key)?source[key]:0;
    if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0)throw Error("CHEST_FORMAT");
    return value;
  };
  return {status:"ok",sealed:{F:count("F"),L:count("L"),X:count("X")}};
}
function receipt(input:unknown) {
  const result=row(input);
  if(result.status!=="opened"||!Array.isArray(result.items))throw Error("CHEST_FORMAT");
  const totals:Record<string,number>=Object.create(null);
  const received=new Set<string>();
  const items=result.items.map(entry=>{
    const {chest_id,reward,amount}=row(entry);
    if(typeof chest_id!=="string"||!uuid.test(chest_id)||received.has(chest_id.toLowerCase())||
        typeof reward!=="string"||!rewardCodes.has(reward)||typeof amount!=="number"||!Number.isSafeInteger(amount)||amount<=0)
      throw Error("CHEST_FORMAT");
    received.add(chest_id.toLowerCase());
    const sum=(totals[reward]??0)+amount;
    if(!Number.isSafeInteger(sum))throw Error("CHEST_FORMAT");
    totals[reward]=sum;
    return {chest_id,reward,amount};
  });
  return {status:"opened",items,totals};
}
/** Mounted only after the Farm V2 launch identity guard. */
export function createFarmTerraceChestHandler(deps:{
  read(actor:string):Promise<unknown>;
  open(actor:string,command:Command):Promise<unknown>;
  enabled():boolean;
}):RequestHandler {
  return async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    const actor:unknown=res.locals.authenticatedUserId;
    if(typeof actor!=="string"||!uuid.test(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){
      res.status(403).json({error:"TERRACE_CHEST_FARM_IDENTITY_REQUIRED"}); return;
    }
    if(!deps.enabled()){res.status(503).json({error:"TERRACE_CHEST_CLOSED"});return;}
    if(req.method!=="GET"&&req.method!=="POST"){res.status(405).json({error:"TERRACE_CHEST_METHOD"});return;}
    let command:Command|undefined;
    try{
      if(hasUnexpectedTerraceQuery(req) || (req.method==="GET"&&req.body!=null&&Object.keys(row(req.body)).length!==0))throw Error("CHEST_INPUT");
      if(req.method==="POST")command=requestBody(req.body);
    }catch{res.status(400).json({error:"TERRACE_CHEST_INPUT"});return;}
    try{res.json(command ? receipt(await deps.open(actor,command)) : counts(await deps.read(actor)));}
    catch{res.status(503).json({error:"TERRACE_CHEST_UNCONFIRMED"});}
  };
}

type ChestQuery=(statement:string,values?:unknown[])=>Promise<{rows:Row[]}>;
type ChestClient={query:ChestQuery;release(destroy?:boolean):void};
type Pool={query(statement:string,values:unknown[]):Promise<{rows:{result?:unknown}[]}>;connect?:()=>Promise<ChestClient>};
const readSql="SELECT farm_v2_terrace_chest_delivery.read_mine($1::uuid) AS result";
const openSql="SELECT farm_v2_terrace_chest_delivery.open_mine($1::uuid,$2::uuid,$3::text,$4::integer) AS result";
const checkNative=`select pg_get_functiondef(r.oid)||chr(10)||pg_get_functiondef(o.oid) definition,
 (session_user=current_user and current_user='farm_v2_runtime' and not(u.rolsuper or u.rolbypassrls)
 and r.prosecdef and o.prosecdef and r.provolatile='s' and o.provolatile='v'
 and 'search_path=pg_catalog'=any(r.proconfig) and 'search_path=pg_catalog'=any(o.proconfig)
 and has_function_privilege(current_user,r.oid,'EXECUTE') and has_function_privilege(current_user,o.oid,'EXECUTE')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) x(role)
  where has_function_privilege(x.role,r.oid,'EXECUTE') or has_function_privilege(x.role,o.oid,'EXECUTE'))
 and not exists(select from unnest(array[r.oid,o.oid]) f(oid)
  join pg_catalog.pg_proc q using(oid) cross join lateral aclexplode(coalesce(q.proacl,acldefault('f',q.proowner))) a where a.grantee=0)
 and to_regclass('farm_v2_terrace_chest_delivery.native_gate_v1') is not null
 and (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where ((n.nspname='terrace_chest' and c.relname in ('native_open_events','open_receipts'))
      or (n.nspname='farm_v2_terrace_sealed_private' and c.relname in ('awards','opened_evidence','source_watermark')))
   and c.relrowsecurity and not has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))=5)
 ready from pg_catalog.pg_proc r join pg_catalog.pg_proc o on o.oid=to_regprocedure($2)
 join pg_catalog.pg_roles u on u.rolname=current_user where r.oid=to_regprocedure($1)`;
const chestSignatures=["farm_v2_terrace_chest_delivery.read_mine(uuid)",
 "farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)"];

export async function runNativeChest(pool:Pick<Pool,"connect">,pin:string|undefined,actor:string,cmd?:Command){
 if(!pin||!/^[a-f0-9]{64}$/.test(pin)||!pool.connect)throw Error("CHEST_NATIVE_REQUIRED");
 const c=await pool.connect();
 let active=false,committing=false,destroy=false;
 try{
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");active=true;
  const auth=(await c.query(checkNative,chestSignatures)).rows;
  if(auth.length!==1||auth[0].ready!==true||typeof auth[0].definition!=="string"||
      createHash("sha256").update(auth[0].definition).digest("hex")!==pin)throw Error("CHEST_NATIVE_REQUIRED");
  const rows=(await c.query(cmd?openSql:readSql,cmd?[actor,cmd.id,cmd.tier,cmd.mode==="one"?1:2147483647]:[actor])).rows;
  if(rows.length!==1)throw Error("CHEST_NATIVE_RECEIPT");
  const result=cmd?receipt(rows[0].result):counts(rows[0].result);
  if(cmd?.mode==="one"&&"items" in result&&result.items.length>1)throw Error("CHEST_NATIVE_RECEIPT");
  if(!cmd){
   await c.query("ROLLBACK");active=false;return result;
  }
  committing=true;await c.query("COMMIT");active=false;committing=false;
  return result;
 }catch(e){destroy=committing||!active;throw e}
 finally{
  if(active&&!committing){try{await c.query("ROLLBACK")}catch{destroy=true}}
  c.release(destroy);
 }
}
export function mountFarmTerraceChest(router:Pick<IRouter,"get"|"post">,pool:Pool) {
 const native=()=>process.env.VERCEL_ENV==="production"||process.env.FARM_V2_TERRACE_CHEST_NATIVE_ONLY==="1";
 const pin=()=>process.env.FARM_V2_TERRACE_CHEST_NATIVE_SHA256;
 const handle=createFarmTerraceChestHandler({
   enabled:()=>process.env.FARM_V2_TERRACE_CHEST_ENABLED==="1",
   read:async(actor)=>native()?runNativeChest(pool,pin(),actor):(await pool.query(readSql,[actor])).rows[0]?.result,
   open:async(actor,cmd)=>native()?runNativeChest(pool,pin(),actor,cmd):(await pool.query(openSql,
      [actor,cmd.id,cmd.tier,cmd.mode==="one"?1:2147483647])).rows[0]?.result,
 });
 router.get("/farm/v2/terrace/chests",handle);
 router.post("/farm/v2/terrace/chests",handle);
}
