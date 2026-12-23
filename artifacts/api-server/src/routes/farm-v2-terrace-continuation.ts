// Closed until both reviewed runtime flags are enabled. The actor is always
// the authenticated Farm identity; a seat/tenure is only an intent selector.
import type { RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
export const CONTINUATION_PATH="/farm/v2/terrace/team/renew-opt-in";
export const continuationReady=(env:Readonly<Record<string,string|undefined>>)=>env.FARM_V2_TERRACE_CONTINUATION_ENABLED==="1"&&env.FARM_V2_TERRACE_CONTINUATION_NATIVE_RELEASED==="1";
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const week=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v&&new Date(v+"T00:00:00Z").getUTCDay()===1;
const time=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const key=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(v);
type Deps={ready:()=>boolean;query:(sql:string,args:unknown[])=>Promise<{rows:{result?:unknown}[]}>;authority:()=>{userId:string;operationId:string;participants?:unknown}|undefined};
export function createContinuationHandler(deps:Deps,mode:"read"|"choice"):RequestHandler {return async(req,res)=>{
 res.setHeader("Cache-Control","private, no-store");
 if(!deps.ready()){res.status(404).json({error:"FARM_TERRACE_CONTINUATION_CLOSED"});return;}
 const actor=res.locals.authenticatedUserId,b=req.body,k=req.header("x-request-id");
 if(!uuid(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){res.status(403).json({error:"FARM_TERRACE_CONTINUATION_IDENTITY_REQUIRED"});return;}
 if(hasUnexpectedTerraceQuery(req)||(mode==="read"?req.method!=="GET"||(b!=null&&(!obj(b)||Object.keys(b).length!==0)):req.method!=="POST"||!obj(b)||Object.keys(b).length!==5||!key(k)||b.requestId!==k||!week(b.week)||!uuid(b.teamId)||!time(b.seatedAt)||typeof b.enabled!=="boolean")){res.status(400).json({error:"FARM_TERRACE_CONTINUATION_INVALID"});return;}
 try{
  let result;
  if(mode==="read")result=await deps.query("select farm_v2_terrace.read_ordinary_continuation_choices_v1($1::uuid) result",[actor.toLowerCase()]);
  else {
   const a=deps.authority();
   if(!a||a.userId!==actor||!uuid(a.operationId)||a.participants!==undefined){res.status(403).json({error:"FARM_TERRACE_CONTINUATION_IDENTITY_REQUIRED"});return;}
   result=await deps.query("select farm_v2_terrace.set_continuation_choice_v1($1::uuid,$2::uuid,$3::text,$4::date,$5::uuid,$6::timestamptz,$7::boolean) result",[actor.toLowerCase(),a.operationId,k,b.week,b.teamId.toLowerCase(),b.seatedAt,b.enabled]);
  }
  const v=result.rows.length===1?result.rows[0]?.result:null;
  if(obj(v)){
   if(v.status==="closed"){res.status(404).json({error:"FARM_TERRACE_CONTINUATION_CLOSED"});return;}
   if(v.status==="identity_required"){res.status(403).json({error:"FARM_TERRACE_CONTINUATION_IDENTITY_REQUIRED"});return;}
   if(mode==="read"&&v.status==="weekly_closed"){res.json({status:"weekly_closed"});return;}
   if(mode==="read"&&v.status==="ok"&&week(v.week)&&Array.isArray(v.choices)&&v.choices.length<=3&&v.choices.every(x=>obj(x)&&uuid(x.teamId)&&time(x.seatedAt)&&typeof x.enabled==="boolean")){res.json({status:"ok",week:v.week,choices:v.choices.map(x=>({teamId:x.teamId,seatedAt:x.seatedAt,enabled:x.enabled}))});return;}
   if(mode==="choice"&&v.status==="ok"&&v.enabled===b.enabled){res.json({status:"ok",requestId:k,enabled:v.enabled});return;}
   if(mode==="choice"&&["intent_conflict","stale_scope","not_member","weekly_closed","captain_required","friend_required"].includes(String(v.status))){res.status(409).json({status:v.status,requestId:k});return;}
  }
 }catch{/* Unknown commit state never authorizes a new request. */}
 res.status(503).json({error:"FARM_TERRACE_CONTINUATION_UNCONFIRMED",...(mode==="choice"?{requestId:k}:{})});
};}
