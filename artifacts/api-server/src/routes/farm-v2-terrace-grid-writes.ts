import type { IRouter, RequestHandler } from "express";
import { sealedLayer } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Terrain";
import { TERRACE_LAYERS, eventArtName } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { parseDamageOutcome, parseGonggongOutcome, parseStrikeOutcome } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Transport";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const grade = /^T(?:0[1-9]|1[0-2])$/;
const mountainTalisman = new Set(["T01","T02","T03","T11","T12"]);
const fruitTalisman = new Set(["T07","T08","T09","T10"]);
const paths = {tap:"tap",talisman:"talisman",damage:"talisman/damage",gonggong:"gonggong"} as const;
type Operation = keyof typeof paths;
type Params = {slot:number|null;auto:boolean} | {id:string;slot:number|null} | {id:string} | Record<never,never>;
export type TerraceGridWriteCommand = {actorId:string;teamId:string;week:string;layer:number;requestId:string;operation:Operation;parameters:Params};
type Command=TerraceGridWriteCommand;
type Run = (command:Command)=>Promise<unknown>;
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

export function verifyFarmTerraceWriteReply(value:unknown, command:Command) {
  if(!obj(value) || typeof value.status!=="string") return;
  const {operation,layer,parameters}=command;
  const legalSlot=(slot:unknown):slot is number=>typeof slot==="number"&&Number.isInteger(slot)&&
    slot>=0&&slot<(TERRACE_LAYERS[layer-1]?.slots??0);
  const validCell=(cell:Record<string,unknown>)=>legalSlot(cell.slot)&&typeof cell.cleared==="boolean"&&
    typeof cell.barrier_left==="number"&&cell.barrier_left<=sealedLayer(layer).slots[cell.slot]!.barrier&&
    cell.cleared===(cell.barrier_left===0)&&typeof cell.damage==="number"&&cell.damage>0;
  if(value.status==="unconfirmed") return {status:"unconfirmed"};
  if(operation==="talisman") {
    const isFruit="id" in parameters && fruitTalisman.has(parameters.id);
    // A native reward is queued for this exact layer, not paid by activation.
    // The existing client only needs the outcome; never return ledger detail.
    if(isFruit && value.status==="ok" && value.activation==="queued" && value.layer===layer &&
       only(value,["status","activation","layer"])) return {status:"ok"};
    if(isFruit && only(value,["status"])) {
      if(value.status==="no_eligible_fruit" || value.status==="layer_talisman_already_queued") return {status:"closed"};
      if(value.status==="weekly_limit") return {status:"daily_limit"};
    }
    return only(value,["status"]) && ["ok","weekly_closed","wrong_layer","daily_limit","closed"].includes(value.status) ? value : undefined;
  }
  const fields=operation==="tap" ? ["status","slot","kind","damage","barrier_left","cleared","marks","quota","event"]
    : operation==="damage" ? ["status","targets","marks"] : ["status","damage","marks","barrier_left"];
  if(!only(value,fields))return;
  if(value.status==="ok") {
    if(operation==="tap"&&(!validCell(value)||!("auto" in parameters)||
        (!parameters.auto&&value.slot!==parameters.slot)))return;
    if(operation==="tap" && (!obj(value.quota) || !only(value.quota,["stamp_remaining","assist_remaining","remaining"]) ||
        (value.event!=null && (!obj(value.event) || !only(value.event,["tier","at","label","sprite_code","code","event_code","event_id"]))))) return;
    if(operation==="tap" && obj(value.event)) {
      const codes=[value.event.sprite_code,value.event.code,value.event.event_code].filter(c=>c!==undefined);
      if(((value.event.event_id!==undefined||codes.length>0) && (typeof value.event.event_id!=="string" || !uuid.test(value.event.event_id))) ||
         (codes.length>0 && (typeof codes[0]!=="string" || codes.some(c=>c!==codes[0]) ||
           typeof value.event.tier!=="number" || !eventArtName(value.event.tier,"",codes[0])))) return;
    }
    if(operation==="damage"){
      if(!("id" in parameters)||!Array.isArray(value.targets)||value.targets.length<1||
         value.targets.length>(parameters.id==="T04"?1:3)||
         !value.targets.every(t=>obj(t)&&only(t,["slot","damage","barrier_left","cleared"])&&validCell(t))||
         new Set(value.targets.map(t=>t.slot)).size!==value.targets.length||
         (parameters.id==="T04"&&!("slot" in parameters&&typeof parameters.slot==="number"&&
           value.targets[0].slot===parameters.slot&&value.targets[0].cleared===true&&
           sealedLayer(layer).slots[parameters.slot]?.material==="rock")))return;
    }
  }
  // A server-owned receipt must match the client-visible contract. A failed
  // projection is not evidence that the write failed; the caller retries its ID.
  if(operation==="tap"){
    const {quota}=parseStrikeOutcome(value);
    if(value.status==="ok"&&(quota.stampRemaining>3||quota.assistRemaining>3||
       quota.remaining!==quota.stampRemaining+quota.assistRemaining))return;
  }
  else if(operation==="damage") parseDamageOutcome(value);
  else if(parseGonggongOutcome(value).damage===0&&value.status==="ok")return;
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
      const receipt=verifyFarmTerraceWriteReply(await run(command),command);
      if(receipt){res.json(receipt);return;}
    } catch { /* Authority missing or result uncertain; no caller data in errors. */ }
    res.status(503).json({error:"FARM_TERRACE_WRITE_UNAVAILABLE"});
  };
}

/** Mount only after the Farm launch identity middleware with an attested native
 * transaction that returns an exact prior receipt before checking live scope. */
export function mountFarmTerraceGridWrites(router:Pick<IRouter,"post">,run?:Run) {
  for(const operation of Object.keys(paths) as Operation[]) {
    router.post("/farm/v2/terrace/grid/"+paths[operation],createFarmTerraceGridWrite(operation,()=>Boolean(run) &&
        process.env.FARM_V2_TERRACE_GRID_664_ENABLED==="1" &&
        process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED==="1",
      run??(async()=>null)));
  }
}
