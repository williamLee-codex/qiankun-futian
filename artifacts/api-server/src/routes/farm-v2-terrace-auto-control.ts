import type { Request, RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
export const TERRACE_AUTO_CONTROL_PATH="/farm/v2/terrace/team/auto";
export const TERRACE_AUTO_STATUS_SQL="select farm_v2_terrace.read_native_auto_hunt_status_v1($1::uuid,$2::uuid,$3::date) as result";
export const TERRACE_AUTO_TOGGLE_SQL="select farm_v2_terrace.set_native_auto_hunt_opt_in_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::timestamptz,$7::boolean,$8::int) as result";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=/^[A-Za-z0-9._:-]{1,120}$/;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
function scope(team:unknown,week:unknown):{teamId:string;week:string}|null{
 if(typeof team!=="string"||!uuid.test(team)||typeof week!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(week))return null;
 const date=new Date(week+"T00:00:00Z");
 if(!Number.isFinite(date.getTime())||date.getUTCDay()!==1||date.toISOString().slice(0,10)!==week)return null;
 return {teamId:team.toLowerCase(),week};
}
const validTenure=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
const validRevision=(v:unknown):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=2147483646;
type StatusQuery=(actor:string,team:string,week:string)=>Promise<unknown>;
type ToggleQuery=(actor:string,id:string,team:string,week:string,seatedAt:string,enable:boolean,revision:number)=>Promise<unknown>;
type Deps={controlReady:()=>boolean; enableReady:()=>boolean;purchaseReady:()=>boolean; read:StatusQuery; toggle:ToggleQuery};
function identity(locals:Record<string,unknown>):string|null{
 const actor=locals.authenticatedUserId;
 return locals.authenticatedAppId==="qiankun-futian"&&typeof actor==="string"&&uuid.test(actor)?actor.toLowerCase():null;
}
export function createFarmTerraceAutoStatus(deps:Deps):RequestHandler {
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!deps.controlReady()){res.status(404).json({error:"FARM_AUTO_HUNT_CONTROL_DISABLED"});return;}
  const actor=identity(res.locals);if(!actor){res.status(403).json({error:"FARM_AUTO_HUNT_IDENTITY_REQUIRED"});return;}
  const q=req.query, context=scope(q.teamId,q.week);
  const extra=Object.keys(q).filter(k=>k!=="teamId"&&k!=="week");
  if(req.method!=="GET"||!context||extra.some(k=>k!=="path")||(extra.length===1&&hasUnexpectedTerraceQuery({path:req.path,query:{path:q.path}}))){
   res.status(400).json({error:"FARM_AUTO_HUNT_SCOPE_INVALID"});return;
  }
  try{
   const raw=await deps.read(actor,context.teamId,context.week);
   if(record(raw)&&["membership_required","identity_required"].includes(String(raw.status))){res.status(403).json({error:"FARM_AUTO_HUNT_MEMBERSHIP_REQUIRED"});return;}
   if(record(raw)&&raw.status==="ok"&&validTenure(raw.seatedAt)&&validRevision(raw.revision)&&typeof raw.owned==="boolean"&&typeof raw.enabled==="boolean"&&typeof raw.canEnable==="boolean"&&typeof raw.purchaseAvailable==="boolean"){
    res.status(200).json({status:"ok",scope:context,seatedAt:raw.seatedAt,revision:raw.revision,owned:raw.owned,enabled:raw.enabled,
     canEnable:raw.canEnable&&deps.enableReady(),purchaseAvailable:raw.purchaseAvailable&&deps.purchaseReady()});return;
   }
  }catch{/* No raw database error or alternate data source. */}
  res.status(503).json({error:"FARM_AUTO_HUNT_STATUS_UNAVAILABLE"});
 };
}
export function parseNativeAutoToggleIntent(req:Pick<Request,"method"|"header"|"body"|"path"|"query">){
 const id=req.header("x-request-id"),body:unknown=req.body;
 const context=record(body)&&record(body.scope)?scope(body.scope.teamId,body.scope.week):null;
 if(req.method!=="POST"||hasUnexpectedTerraceQuery(req)||!id||!key.test(id)||!record(body)||Object.keys(body).length!==5||
   !record(body.scope)||Object.keys(body.scope).length!==2||!context||body.requestId!==id||!validTenure(body.seatedAt)||typeof body.enabled!=="boolean"||!validRevision(body.expectedRevision))return null;
 return {id,context,seatedAt:body.seatedAt,enabled:body.enabled,expectedRevision:body.expectedRevision};
}
export function createFarmTerraceAutoToggle(deps:Deps):RequestHandler{
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!deps.controlReady()){res.status(404).json({error:"FARM_AUTO_HUNT_CONTROL_DISABLED"});return;}
  const actor=identity(res.locals);if(!actor){res.status(403).json({error:"FARM_AUTO_HUNT_IDENTITY_REQUIRED"});return;}
  const body=parseNativeAutoToggleIntent(req);
  if(!body){res.status(400).json({error:"FARM_AUTO_HUNT_INTENT_INVALID"});return;}
  const {id,context}=body;
  // An enable may not enter authority while the production scheduler is closed.
  // This is not a terminal write receipt; its original request ID must persist.
  // A stop remains available regardless of all purchase/run/entitlement gates.
  if(body.enabled&&!deps.enableReady()){
    res.status(404).json({error:"FARM_AUTO_HUNT_RUN_CLOSED"});return;
  }
  try{
   const raw=await deps.toggle(actor,id,context.teamId,context.week,body.seatedAt,body.enabled,body.expectedRevision);
   if(record(raw)&&raw.status==="ok"&&raw.enabled===body.enabled&&raw.revision===body.expectedRevision+1){
     res.status(200).json({status:"ok",requestId:id,enabled:raw.enabled,revision:raw.revision});return;
   }
   if(record(raw)&&typeof raw.status==="string"&&["revision_conflict","stale_scope","membership_required","not_entitled","intent_conflict"].includes(raw.status)){
    res.status(409).json({status:raw.status,requestId:id});return;
   }
   if(record(raw)&&raw.status==="identity_required"){res.status(403).json({error:"FARM_AUTO_HUNT_IDENTITY_REQUIRED"});return;}
   if(record(raw)&&raw.status==="closed"){res.status(404).json({error:"FARM_AUTO_HUNT_RUN_CLOSED"});return;}
  }catch{/* Request identity remains recoverable; no replacement transaction. */}
  res.status(503).json({error:"FARM_AUTO_HUNT_TOGGLE_UNCONFIRMED",requestId:id});
 };
}
