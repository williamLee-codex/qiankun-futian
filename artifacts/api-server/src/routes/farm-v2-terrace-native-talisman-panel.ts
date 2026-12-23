import type { RequestHandler } from "express";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";

export const TalismanPanelSQL="SELECT farm_v2_terrace.read_native_talisman_panel_v1($1::uuid) AS result";
type Query=(sql:string,params:string[])=>Promise<{rows:{result?:unknown}[]}>;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const id=/^T(0[1-9]|1[0-2])$/;
const labels:Record<string,string>={
 T01:"天工保底符",T02:"天工增擊符",T03:"天工滿印符",T05:"天工裂地符",
 T07:"天工豐收符",T08:"朱果賜福符",T09:"菩提賜福符",T10:"造化賜福符",
 T11:"天工感應符",T12:"天工問道符"
};
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
function exact(v:Record<string,unknown>,keys:readonly string[]){
 return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function monday(v:unknown):v is string{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+"T00:00:00.000Z");
 return Number.isFinite(d.getTime())&&d.getUTCDay()===1&&d.toISOString().slice(0,10)===v;
}
export function safeTalismanPanel(v:unknown):boolean{
 if(!obj(v)||!exact(v,["status","teamId","week","layer","bag","effects"])||v.status!=="ok"||
 typeof v.teamId!=="string"||!uuid.test(v.teamId)||!monday(v.week)||typeof v.layer!=="number"||
 !Number.isInteger(v.layer)||v.layer<1||v.layer>13||!obj(v.bag)||!Array.isArray(v.effects))return false;
 if(!Object.entries(v.bag).every(([k,n])=>id.test(k)&&typeof n==="number"&&Number.isSafeInteger(n)&&n>0))return false;
 const seen=new Set<string>();
 return v.effects.every(e=>{
   if(!obj(e)||!exact(e,["id","name","remaining"])||typeof e.id!=="string"||!Object.hasOwn(labels,e.id)||
   e.name!==labels[e.id]||typeof e.remaining!=="number"||!Number.isSafeInteger(e.remaining)||e.remaining<=0||seen.has(e.id))return false;
   if(v.layer===13&&!["T01","T02","T03","T11","T12"].includes(e.id))return false;
   seen.add(e.id);return true;
 });
}
export function createNativeTalismanPanel(enabled:()=>boolean,query:Query):RequestHandler{
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!enabled()){res.status(404).json({error:"FARM_TERRACE_TALISMAN_CLOSED"});return;}
  const actor:unknown=res.locals.authenticatedUserId;
  if(typeof actor!=="string"||!uuid.test(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){
   res.status(403).json({error:"FARM_TERRACE_TALISMAN_IDENTITY_REQUIRED"});return;
  }
  if(hasUnexpectedTerraceQuery(req)||(req.body!=null&&(!obj(req.body)||Object.keys(req.body).length!==0))){
   res.status(400).json({error:"INVALID_FARM_TERRACE_TALISMAN_PANEL_REQUEST"});return;
  }
  try {
   const q=await query(TalismanPanelSQL,[actor.toLowerCase()]);
   const v=q.rows.length===1?q.rows[0]?.result:undefined;
   if(obj(v)){
    if(v.status==="closed"){res.status(404).json({error:"FARM_TERRACE_TALISMAN_CLOSED"});return;}
    if(v.status==="identity_required"||v.status==="not_member"){res.status(403).json({error:"FARM_TERRACE_TALISMAN_IDENTITY_REQUIRED"});return;}
    if(v.status==="team_selection_required"){res.status(409).json({error:"FARM_TERRACE_TEAM_SELECTION_REQUIRED"});return;}
    if(v.status==="weekly_closed"){res.status(409).json({error:"FARM_TERRACE_WEEKLY_CLOSED"});return;}
    if(safeTalismanPanel(v)){res.json(v);return;}
   }
  } catch { /* fail closed; never disclose owner function errors or schema details */ }
  res.status(503).json({error:"FARM_TERRACE_TALISMAN_PANEL_NOT_READY"});
 };
}
