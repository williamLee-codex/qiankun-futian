import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { hasUnexpectedTerraceQuery } from './farm-v2-terrace-query';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hex=/^[0-9a-f]{64}$/;
type Query=(sql:string,values:string[])=>Promise<{rows:Record<string,unknown>[]}>;
const signatures=['farm_v2_terrace.read_grid_boards_native_only_v1(uuid)','farm_v2_terrace.read_grid_boards_v1(uuid)'];
const contract=`SELECT pg_get_functiondef(n.oid)||chr(10)||pg_get_functiondef(s.oid) AS definition,
 (u.rolname='farm_v2_runtime' AND NOT u.rolsuper AND NOT u.rolbypassrls
  AND n.provolatile='s' AND n.prosecdef AND n.proconfig @> ARRAY['search_path=pg_catalog']::text[]
  AND s.provolatile='s' AND s.prosecdef AND s.proconfig @> ARRAY['search_path=pg_catalog']::text[]
  AND has_function_privilege(current_user,n.oid,'EXECUTE')
  AND NOT EXISTS (SELECT FROM unnest(ARRAY[n.oid,s.oid]) f(oid)
      JOIN pg_proc q USING(oid) CROSS JOIN LATERAL aclexplode(coalesce(q.proacl,acldefault('f',q.proowner))) a WHERE a.grantee=0)
  AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r(role)
      WHERE has_function_privilege(r.role,n.oid,'EXECUTE') OR has_function_privilege(r.role,s.oid,'EXECUTE'))
 ) AS ready
 FROM pg_proc n JOIN pg_proc s ON s.oid=to_regprocedure($2)
 JOIN pg_roles u ON u.rolname=current_user WHERE n.oid=to_regprocedure($1)`;
const readSql='SELECT farm_v2_terrace.read_grid_boards_native_only_v1($1::uuid) AS result';
function safeLabel(v:unknown):v is string{return typeof v==='string' && v.trim().length>0 && v.length<=120 && !uuid.test(v) && !/[\u0000-\u001f\u007f]/.test(v)}
export function safeNativeBoardReply(value:unknown):boolean {
 if(!value || typeof value!=='object' || Array.isArray(value))return false;
 const body=value as Record<string,unknown>;
 if(Object.keys(body).length!==3)return false;
 return ['harmony','craft','breach'].every(board=>{
  const rows=body[board];if(!Array.isArray(rows))return false;
  let prior=0,rank=0,previousValue:number|undefined;
  return rows.every((row:unknown,i:number)=>{
   if(!row||typeof row!=='object'||Array.isArray(row))return false;
   const r=row as Record<string,unknown>;
   if(Object.keys(r).sort().join(',')!=='player,rank,team,value'|| !safeLabel(r.player)|| !safeLabel(r.team)||
     typeof r.value!=='number'||!Number.isSafeInteger(r.value)||r.value<0||typeof r.rank!=='number'||!Number.isSafeInteger(r.rank)||r.rank<prior||
     (board==='harmony'&&r.player!==r.team)||(board!=='harmony'&&!['本人','其他仙友'].includes(r.player))||(previousValue!==undefined&&r.value>previousValue))return false;
   if(previousValue!==r.value){rank=i+1;previousValue=r.value;}
   if(r.rank!==rank)return false;prior=r.rank;return true;
  });
 });
}
export function createNativeTerraceBoardsRead(enabled:()=>boolean,pin:()=>string|undefined,query:Query):RequestHandler {
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  if(!enabled()){res.status(404).json({error:'FARM_TERRACE_NATIVE_BOARDS_DISABLED'});return;}
  const actor:unknown=res.locals.authenticatedUserId;
  if(typeof actor!=='string'||!uuid.test(actor)||res.locals.authenticatedAppId!=='qiankun-futian'){res.status(403).json({error:'FARM_TERRACE_IDENTITY_REQUIRED'});return;}
  if(hasUnexpectedTerraceQuery(req)||(req.body!=null&&(typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length))){res.status(400).json({error:'INVALID_NATIVE_BOARDS_REQUEST'});return;}
  try{
   const sha=pin();if(!sha||!hex.test(sha))throw Error('BOARD_PIN_REQUIRED');
   const rows=(await query(contract,signatures)).rows;
   if(rows.length!==1||rows[0].ready!==true||typeof rows[0].definition!=='string'||createHash('sha256').update(rows[0].definition).digest('hex')!==sha)throw Error('BOARD_NATIVE_REQUIRED');
   const reply=(await query(readSql,[actor])).rows;
   if(reply.length===1&&safeNativeBoardReply(reply[0].result)){res.json(reply[0].result);return;}
  }catch{/* closed; no source details or fabricated rows */}
  res.status(503).json({error:'FARM_TERRACE_NATIVE_BOARDS_NOT_READY'});
 };
}
