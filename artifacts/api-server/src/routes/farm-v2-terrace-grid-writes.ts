import type { IRouter, RequestHandler } from "express";
import { TERRACE_LAYERS, eventArtName } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { parseDamageOutcome, parseGonggongOutcome, parseStrikeOutcome } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Transport";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const grade = /^T(?:0[1-9]|1[0-2])$/;
const mountainTalisman = new Set(["T01","T02","T03","T11","T12"]);
const paths = {tap:"tap",talisman:"talisman",damage:"talisman/damage",gonggong:"gonggong"} as const;
type Operation = keyof typeof paths;
type Params = {slot:number|null;auto:boolean} | {id:string;slot:number|null} | {id:string} | Record<never,never>;
type Command = {actorId:string;teamId:string;week:string;layer:number;requestId:string;operation:Operation;parameters:Params};
type Run = (command:Command,launchToken?:unknown)=>Promise<unknown>;
const obj=(v:unknown):v is Record<string,unknown> => typeof v==="object" && v!==null && !Array.isArray(v);
const only=(v:Record<string,unknown>, keys:readonly string[])=>Object.keys(v).every(k=>keys.includes(k));
function monday(v:unknown):v is string {
  if(typeof v!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d=new Date(v+"T00:00:00.000Z");
  return Number.isFinite(d.getTime()) && d.getUTCDay()===1 && d.toISOString().slice(0,10)===v;
}
function canonical(body:unknown, id:unknown, operation:Operation, actorId:string):Command|undefined {
  if(!obj(body) || typeof id!=="string" || !key.test(id) || body.requestId!==id || !obj(body.scope)) return;
  const scope=body.scope;
  if(!only(scope,["teamId","week","layer"]) || typeof scope.teamId!=="string" || !uuid.test(scope.teamId) ||
     !monday(scope.week) || typeof scope.layer!=="number" || !Number.isInteger(scope.layer) ||
     scope.layer<1 || scope.layer>13) return;
  const identity={actorId,teamId:scope.teamId.toLowerCase(),week:scope.week,layer:scope.layer,requestId:id,operation};
  const slot = (v:unknown): v is number => typeof v==="number" && Number.isSafeInteger(v) &&
    v>=0 && v<(TERRACE_LAYERS[identity.layer-1]?.slots??0);
  const base=["requestId","scope"];
  if(operation==="tap") {
    if(identity.layer===13 || !only(body,[...base,"slot","auto"]) || typeof body.auto!=="boolean") return;
    if(body.auto && body.slot===null) return {...identity,parameters:{slot:null,auto:true}};
    if(!body.auto && slot(body.slot)) return {...identity,parameters:{slot:body.slot,auto:false}};
  } else if(operation==="damage") {
    if(identity.layer===13 || !only(body,[...base,"id","slot"])) return;
    if(body.id==="T04" && slot(body.slot)) return {...identity,parameters:{id:body.id,slot:body.slot}};
    if(body.id==="T06" && body.slot===null) return {...identity,parameters:{id:body.id,slot:null}};
  } else if(operation==="talisman") {
    if(!only(body,[...base,"id"]) || typeof body.id!=="string" || !grade.test(body.id) ||
       body.id==="T04" || body.id==="T06" || (identity.layer===13 && !mountainTalisman.has(body.id))) return;
    return {...identity,parameters:{id:body.id}};
  } else if(identity.layer===13 && only(body,base)) {
    return {...identity,parameters:{}};
  }
  return undefined;
}

function verifiedReply(value:unknown, operation:Operation) {
  if(!obj(value) || typeof value.status!=="string") return;
  if(value.status==="unconfirmed") return {status:"unconfirmed"};
  if(operation==="talisman") {
    return only(value,["status"]) && ["ok","weekly_closed","wrong_layer","daily_limit","closed"].includes(value.status) ? value : undefined;
  }
  const fields=operation==="tap" ? ["status","slot","kind","damage","barrier_left","cleared","marks","quota","event"]
    : operation==="damage" ? ["status","targets","marks"] : ["status","damage","marks"];
  if(!only(value,fields))return;
  if(value.status==="ok") {
    if(operation==="gonggong" && [value.damage,value.marks].some(n=>typeof n!=="number" || !Number.isSafeInteger(n) || n<=0)) return;
    if(operation==="tap" && (!obj(value.quota) || !only(value.quota,["stamp_remaining","assist_remaining","remaining"]) ||
        (value.event!=null && (!obj(value.event) || !only(value.event,["tier","at","label","sprite_code","code","event_code","event_id"]))))) return;
    if(operation==="tap" && obj(value.event)) {
      const codes=[value.event.sprite_code,value.event.code,value.event.event_code].filter(c=>c!==undefined);
      if((value.event.event_id!==undefined && (typeof value.event.event_id!=="string" || !uuid.test(value.event.event_id))) ||
         (codes.length>0 && (typeof codes[0]!=="string" || codes.some(c=>c!==codes[0]) ||
           typeof value.event.tier!=="number" || !eventArtName(value.event.tier,"",codes[0])))) return;
    }
    if(operation==="damage" && (!Array.isArray(value.targets) ||
        !value.targets.every(t=>obj(t) && only(t,["slot","damage","barrier_left","cleared"])))) return;
  }
  // A server-owned receipt must match the client-visible contract. A failed
  // projection is not evidence that the write failed; the caller retries its ID.
  if(operation==="tap") parseStrikeOutcome(value);
  else if(operation==="damage") parseDamageOutcome(value);
  else parseGonggongOutcome(value);
  return value.status==="ok" ? value : {status:value.status};
}

export function createFarmTerraceGridWrite(operation:Operation,enabled:()=>boolean,run:Run):RequestHandler {
  return async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    if(!enabled()){res.status(404).json({error:"FARM_TERRACE_WRITE_DISABLED"});return;}
    const actor:unknown=res.locals.authenticatedUserId;
    if(typeof actor!=="string" || !uuid.test(actor) || res.locals.authenticatedAppId!=="qiankun-futian"){
      res.status(403).json({error:"FARM_TERRACE_IDENTITY_REQUIRED"});return;
    }
    const command=canonical(req.body,req.header("x-request-id"),operation,actor.toLowerCase());
    if(Object.keys(req.query).length || !command){res.status(400).json({error:"FARM_TERRACE_INVALID_WRITE"});return;}
    try {
      const receipt=verifiedReply(await run(command,res.locals.launchToken),operation);
      if(receipt){res.json(receipt);return;}
    } catch { /* Authority missing or result uncertain; no caller data in errors. */ }
    res.status(503).json({error:"FARM_TERRACE_WRITE_UNAVAILABLE"});
  };
}

/** Mount only after the Farm launch identity middleware with an attested native
 * transaction that returns an exact prior receipt before checking live scope. */
export function mountFarmTerraceGridWrites(router:Pick<IRouter,"post">,run?:Run,manualTap?:Run,nativeGonggong?:Run) {
  for(const operation of Object.keys(paths) as Operation[]) {
    // Neither a generic grid handler nor its flag proves native mountain authority.
    const handler=operation==="tap"?manualTap:operation==="gonggong"?nativeGonggong:run;
    router.post("/farm/v2/terrace/grid/"+paths[operation],createFarmTerraceGridWrite(operation,()=>Boolean(handler) &&
        (operation!=="tap" || process.env.FARM_V2_TERRACE_MANUAL_PRIMARY_ENABLED==="1") &&
        (operation!=="gonggong" || process.env.FARM_V2_TERRACE_NATIVE_GONGGONG_ENABLED==="1") &&
        process.env.FARM_V2_TERRACE_GRID_664_ENABLED==="1" &&
        process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED==="1",
      handler??(async()=>null)));
  }
}