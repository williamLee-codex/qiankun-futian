import type { RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
export const GONGGONG_PANEL_PATH="/farm/v2/terrace/grid/gonggong";
export const GONGGONG_PANEL_SQL="SELECT farm_v2_terrace.read_native_gonggong_panel_v1($1::uuid) AS result";
type Query=(sql:string,args:[string])=>Promise<{rows:{result?:unknown}[]}>;
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function monday(v:unknown):boolean{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+"T00:00:00.000Z");
 return Number.isFinite(d.getTime())&&d.getUTCDay()===1&&d.toISOString().slice(0,10)===v;
}
export function safeGonggongPanel(v:unknown):boolean{
 return obj(v)&&Object.keys(v).sort().join(",")==="layer,open,remaining,status,teamId,week"&&v.status==="ok"&&
 typeof v.teamId==="string"&&uuid.test(v.teamId)&&monday(v.week)&&v.layer===13&&typeof v.open==="boolean"&&
 typeof v.remaining==="number"&&Number.isInteger(v.remaining)&&v.remaining>=0&&v.remaining<=3&&
 (v.open||v.remaining===0);
}
export function createNativeGonggongPanel(enabled:()=>boolean,query:Query):RequestHandler{
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!enabled()){res.status(404).json({error:"FARM_TERRACE_GONGGONG_CLOSED"});return;}
  const actor=res.locals.authenticatedUserId;
  if(typeof actor!=="string"||!uuid.test(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){
   res.status(403).json({error:"FARM_TERRACE_GONGGONG_IDENTITY_REQUIRED"});return;
  }
  if(req.method!=="GET"||hasUnexpectedTerraceQuery(req)||(req.body!=null&&(!obj(req.body)||Object.keys(req.body).length))){
   res.status(400).json({error:"INVALID_FARM_TERRACE_GONGGONG_PANEL_REQUEST"});return;
  }
  try{
   const q=await query(GONGGONG_PANEL_SQL,[actor.toLowerCase()]);
   const v=q.rows.length===1?q.rows[0]?.result:undefined;
   if(obj(v)){
    if(v.status==="closed"){res.status(404).json({error:"FARM_TERRACE_GONGGONG_CLOSED"});return;}
    if(v.status==="identity_required"||v.status==="not_member"){res.status(403).json({error:"FARM_TERRACE_GONGGONG_IDENTITY_REQUIRED"});return;}
    if(v.status==="team_selection_required"){res.status(409).json({error:"FARM_TERRACE_TEAM_SELECTION_REQUIRED"});return;}
    if(v.status==="weekly_closed"){res.status(409).json({error:"FARM_TERRACE_WEEKLY_CLOSED"});return;}
    if(safeGonggongPanel(v)){res.status(200).json(v);return;}
   }
  }catch{/* No private data, SQL exception, or synthetic fallback. */}
  res.status(503).json({error:"FARM_TERRACE_GONGGONG_PANEL_NOT_READY"});
 };
}
