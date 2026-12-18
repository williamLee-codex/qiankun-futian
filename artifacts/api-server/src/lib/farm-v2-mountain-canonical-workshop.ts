import {createHash} from "node:crypto";
import {farmAuthorityContext} from "./farm-v2-authority-context";

const signature="public.farm_v2_merit_workshop(uuid,text,text,jsonb,boolean)";
const sourceHash="0707298f6a54c88f2649478993a4c4e88e9114253a46fdd1626d92837edbca42";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=/^[A-Za-z0-9._:-]{1,120}$/;
const plan="select public.farm_v2_merit_workshop($1::uuid,$2::text,$3::text,$4::jsonb,false) as receipt";
const attest=`select pg_get_functiondef(p.oid) definition,
 (session_user=current_user and current_user='farm_v2_runtime' and not(r.rolsuper or r.rolbypassrls)
 and p.prosecdef and 'search_path=pg_catalog'=any(p.proconfig)
 and has_function_privilege(current_user,p.oid,'EXECUTE')
 and not has_function_privilege('anon',p.oid,'EXECUTE')
 and not has_function_privilege('authenticated',p.oid,'EXECUTE')
 and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0)) ready
 from pg_catalog.pg_proc p join pg_catalog.pg_roles r on r.rolname=current_user
 where p.oid=to_regprocedure($1)`;
const object=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
type Client={query(sql:string,values?:unknown[]):Promise<{rows:Record<string,unknown>[]}>;release(destroy?:boolean):void};

export function canonicalMountainWorkshopReady(connect:()=>Promise<Client>, pinned=sourceHash){
 return async ()=>{
  const c=await connect();
  let destroy=false;
  try {
   const src=(await c.query(attest,[signature])).rows;
   return src.length===1&&src[0].ready===true&&typeof src[0].definition==="string"&&
      createHash("sha256").update(src[0].definition).digest("hex")===pinned;
  } catch {destroy=true;return false;}
  finally {c.release(destroy);}
 };
}

/** Called only inside the existing authorized POST:/farm/v2/workshop.
 * The shipped Supabase RPC validates that exact permit and atomically owns the
 * pot, merit, permanent aura, and achievement sources. Never dual-write. */
export function canonicalMountainWorkshop(connect:()=>Promise<Client>, pinned=sourceHash){
 return async (actor:string,key:string,command:unknown)=>{
  const permit=farmAuthorityContext.getStore();
  if(!permit||permit.userId!==actor||!uuid.test(actor)||!uuid.test(permit.operationId)||!id.test(key)||
     !object(command)||Object.keys(command).length!==2||command.kind!=="plantMountain"||typeof command.species!=="number"||
     !Number.isInteger(command.species)||command.species<1||command.species>6)return null;
  const c=await connect();
  let open=false,committing=false,destroy=false;
  try{
   await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");open=true;
   const src=(await c.query(attest,[signature])).rows;
   if(src.length!==1||src[0].ready!==true||typeof src[0].definition!=="string"||
      createHash("sha256").update(src[0].definition).digest("hex")!==pinned)return null;
   const out=(await c.query(plan,[permit.operationId,actor,key,JSON.stringify(command)])).rows;
   const rec=out.length===1?out[0].receipt:null;
   const natural=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0;
   if(!object(rec)||rec.status!=="committed"||rec.kind!=="plantMountain"||rec.species!==command.species||
      !natural(rec.meritGain)||!natural(rec.auraGain)||!Array.isArray(rec.newRealms))return null;
   committing=true;await c.query("COMMIT");open=false;committing=false;
   return {status:"committed",kind:"plantMountain",species:command.species,requestId:key,
    meritGain:rec.meritGain,permanentAuraGain:rec.auraGain,newRealms:rec.newRealms};
  }catch(e){destroy=committing||!open;throw e}
  finally{
   if(open&&!committing){try{await c.query("ROLLBACK")}catch{destroy=true}}
   c.release(destroy);
  }
 };
}
