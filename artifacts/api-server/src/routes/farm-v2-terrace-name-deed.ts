import type { RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";

export const NAME_DEED_STATUS_PATH = "/farm/v2/terrace/name-deed";
export const NAME_DEED_PURCHASE_PATH = "/farm/v2/terrace/name-deed/purchase";
const readSql = "select farm_v2_terrace.read_native_name_deed_status_v1($1::uuid) as result";
const purchaseSql = "select farm_v2_terrace.purchase_native_name_deed_with_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::timestamptz) as result";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const nameDeedReady = (env:Readonly<Record<string,string|undefined>>) => env.FARM_V2_TERRACE_NAME_DEED_ENABLED === "1" && env.FARM_V2_TERRACE_NAME_DEED_NATIVE_RELEASED === "1";
const validWeek = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v+"T00:00:00.000Z")) && new Date(v+"T00:00:00.000Z").toISOString().slice(0,10)===v && new Date(v+"T00:00:00.000Z").getUTCDay()===1;
const validTime = (v:unknown): v is string => typeof v==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
const validUUID=(v:unknown):v is string=>typeof v==="string"&&uuid.test(v);
type Dependencies = { ready:()=>boolean; query:(sql:string,args:string[])=>Promise<{rows:{result?:unknown}[]}>; authority:()=>{userId:string;operationId:string;participants?:unknown}|undefined };
const validEligibility=(v:unknown)=>object(v)&&typeof v.status==="string"&&["qualified","finalized_evidence_required","already_owned","already_owns_another_name","not_eligible"].includes(v.status)&&typeof v.qualifyingWeeks==="number"&&Number.isSafeInteger(v.qualifyingWeeks)&&v.qualifyingWeeks>=0&&v.qualifies===(v.status==="qualified")&&(v.status!=="qualified"||v.qualifyingWeeks>=3);
export function createNameDeedHandler(deps:Dependencies,mode:"read"|"purchase"):RequestHandler{
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!deps.ready()){res.status(404).json({error:"FARM_NAME_DEED_CLOSED"});return;}
  const actor=res.locals.authenticatedUserId;
  if(!validUUID(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){res.status(403).json({error:"FARM_NAME_DEED_IDENTITY_REQUIRED"});return;}
  const requestId=req.header("x-request-id"),body=req.body;
  if(hasUnexpectedTerraceQuery(req)|| (mode==="read" ? req.method!=="GET"||(body!=null&&(!object(body)||Object.keys(body).length!==0)) : req.method!=="POST"||!requestId||!key.test(requestId)||!object(body)||Object.keys(body).length!==4||body.requestId!==requestId||!validUUID(body.teamId)||!validWeek(body.week)||!validTime(body.seatedAt))){res.status(400).json({error:"FARM_NAME_DEED_INVALID"});return;}
  try{
    const args=[actor.toLowerCase()];
    if(mode==="purchase"){
      const auth=deps.authority();
      if(!auth||auth.userId!==actor||auth.participants!==undefined||!validUUID(auth.operationId)){res.status(403).json({error:"FARM_NAME_DEED_IDENTITY_REQUIRED"});return;}
      args.push(auth.operationId,requestId!,body.teamId.toLowerCase(),body.week,body.seatedAt);
    }
    const q=await deps.query(mode==="read"?readSql:purchaseSql,args);
    const v=q.rows.length===1?q.rows[0]?.result:null;
    if(object(v)){
      if(v.status==="closed"||v.status==="purchase_closed"){res.status(404).json({error:"FARM_NAME_DEED_CLOSED"});return;}
      if(v.status==="identity_required"){res.status(403).json({error:"FARM_NAME_DEED_IDENTITY_REQUIRED"});return;}
      if(mode==="read"&&["not_eligible","weekly_closed","team_selection_required"].includes(String(v.status))){res.status(200).json({status:v.status});return;}
      if(mode==="read"&&v.status==="ok"&&validUUID(v.teamId)&&validWeek(v.week)&&validTime(v.seatedAt)&&typeof v.displayName==="string"&&v.displayName.length>0&&v.displayName.length<=120&&validEligibility(v.eligibility)&&typeof v.owned==="boolean"&&typeof v.assigned==="boolean"&&(!v.assigned||v.owned)){res.status(200).json({status:"ok",teamId:v.teamId,week:v.week,seatedAt:v.seatedAt,displayName:v.displayName,eligibility:v.eligibility,owned:v.owned,assigned:v.assigned});return;}
      if(mode==="purchase"&&(v.status==="purchased"||v.status==="already_owned")&&validUUID(v.transactionId)&&v.teamId===body.teamId.toLowerCase()&&v.week===body.week&&v.assigned===true){res.status(200).json({status:v.status,requestId,transactionId:v.transactionId,teamId:v.teamId,week:v.week,assigned:true});return;}
      if(mode==="purchase"&&["not_eligible","stale_scope","assignment_conflict","already_owns_another_name","name_already_owned","finalized_evidence_required","insufficient_funds","wallet_not_active"].includes(String(v.status))){res.status(409).json({status:v.status,requestId});return;}
    }
  }catch{/* Never represent unknown commit state as failure or retry. */}
  res.status(503).json({error:"FARM_NAME_DEED_UNCONFIRMED",...(mode==="purchase"?{requestId}:{})});
 };
}
