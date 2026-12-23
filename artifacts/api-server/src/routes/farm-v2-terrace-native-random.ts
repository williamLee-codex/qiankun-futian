import type { RequestHandler } from "express";
import {hasUnexpectedTerraceQuery} from "./farm-v2-terrace-query";
export const RANDOM_STATUS_PATH="/farm/v2/terrace/team/random-opt-in";
export const RANDOM_MATCH_PATH="/farm/v2/terrace/team/match";
export const nativeRandomReady=(env:Readonly<Record<string,string|undefined>>)=>env.FARM_V2_TERRACE_RANDOM_MATCH_ENABLED==="1"&&env.FARM_V2_TERRACE_NATIVE_RANDOM_COLOCATED_RELEASED==="1";
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const week=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v&&new Date(v+'T00:00:00Z').getUTCDay()===1;
const time=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const rev=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=2147483646;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(v);
type Deps={ready:()=>boolean;query:(sql:string,args:unknown[])=>Promise<{rows:{result?:unknown}[]}>;authority:()=>{userId:string;operationId:string;participants?:unknown}|undefined};
export function createNativeRandomHandler(deps:Deps,mode:'read'|'opt-in'|'match'):RequestHandler{return async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store');
 if(!deps.ready()){res.status(404).json({error:'FARM_TERRACE_RANDOM_CLOSED'});return;}
 const actor:unknown=res.locals.authenticatedUserId;
 if(!uuid(actor)||res.locals.authenticatedAppId!=='qiankun-futian'){res.status(403).json({error:'FARM_TERRACE_RANDOM_IDENTITY_REQUIRED'});return;}
 const b=req.body, k=req.header('x-request-id');
 if(hasUnexpectedTerraceQuery(req)||(mode==='read'?req.method!=='GET'||(b!=null&&(!obj(b)||Object.keys(b).length!==0)):req.method!=='POST'||!obj(b)||!key(k)||b.requestId!==k||!week(b.week)||(mode==='match'?Object.keys(b).length!==2:Object.keys(b).length!==6||!uuid(b.teamId)||!time(b.seatedAt)||typeof b.enabled!=='boolean'||!rev(b.expectedRevision)))){res.status(400).json({error:'FARM_TERRACE_RANDOM_INVALID'});return;}
 try{
  let q:string;let args:unknown[]=[actor.toLowerCase()];
  if(mode==='read')q='select farm_v2_terrace.read_native_random_status_v1($1::uuid) as result';
  else{
   const a=deps.authority();if(!a||a.userId!==actor||!uuid(a.operationId)||a.participants!==undefined){res.status(403).json({error:'FARM_TERRACE_RANDOM_IDENTITY_REQUIRED'});return;}
   args.push(a.operationId,k);
   if(mode==='match'){q='select farm_v2_terrace.match_native_colocated_team_v1($1::uuid,$2::uuid,$3::text,$4::date) as result';args.push(b.week);}
   else{q='select farm_v2_terrace.set_native_random_opt_in_with_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::timestamptz,$7::boolean,$8::integer) as result';args.push(b.teamId.toLowerCase(),b.week,b.seatedAt,b.enabled,b.expectedRevision);}
  }
  const out=await deps.query(q,args),v=out.rows.length===1?out.rows[0]?.result:null;
  if(obj(v)){
   if(v.status==='closed'){res.status(404).json({error:'FARM_TERRACE_RANDOM_CLOSED'});return;}
   if(v.status==='identity_required'){res.status(403).json({error:'FARM_TERRACE_RANDOM_IDENTITY_REQUIRED'});return;}
   if(mode==='read'&&v.status==='weekly_closed'){res.json({status:'weekly_closed'});return;}
   if(mode==='read'&&v.status==='ok'&&week(v.week)&&Array.isArray(v.captains)&&v.captains.length<=3&&v.captains.every(x=>obj(x)&&uuid(x.teamId)&&time(x.seatedAt)&&typeof x.enabled==='boolean'&&rev(x.revision))){res.json({status:'ok',week:v.week,captains:v.captains.map(x=>({teamId:x.teamId,seatedAt:x.seatedAt,enabled:x.enabled,revision:x.revision}))});return;}
   if(mode==='match'&&v.status==='joined'&&uuid(v.teamId)&&v.week===b.week&&Number.isInteger(v.seat)&&Number(v.seat)>=1&&Number(v.seat)<=50){res.json({status:'joined',requestId:k,teamId:v.teamId,week:v.week,seat:v.seat});return;}
   if(mode==='opt-in'&&v.status==='ok'&&v.enabled===b.enabled&&v.revision===b.expectedRevision+1){res.json({status:'ok',requestId:k,enabled:v.enabled,revision:v.revision});return;}
   if(mode!=='read'&&['weekly_closed','no_candidate','friend_capacity_full','friend_not_eligible','intent_conflict','stale_scope','captain_required','revision_conflict'].includes(String(v.status))){res.status(409).json({status:v.status,requestId:k});return;}
  }
 }catch{/* Unknown is never a fresh request nor a definitive rejection. */}
 res.status(503).json({error:'FARM_TERRACE_RANDOM_UNCONFIRMED',...(mode==='read'?{}:{requestId:k})});
};}
