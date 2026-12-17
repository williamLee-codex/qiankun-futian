import type { IRouter } from "express";
import { projectMountainReadOnly } from "../lib/farm-v2-mountain-read-projection";

type ReadVerifiedMountain = (ownerId: string) => Promise<{ ownerId: string; snapshot: unknown; plantMode?: "workshop" } | null>;
const farmSession = /^fvs1\.[A-Za-z0-9_-]{43}$/;
const ownerId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

/** Mounted only after Farm identity middleware. Never infer totals using
 * legacy species flags or a synthetic empty history while the ledger is absent.
 */
export function mountFarmV2MountainRead(router: IRouter, readVerified?: ReadVerifiedMountain, plantEnabled?:()=>boolean) {
  router.get("/farm/v2/mountain/state", async (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { authenticatedUserId, authenticatedAppId, launchToken } = res.locals;
    if (typeof authenticatedUserId !== "string" || !ownerId.test(authenticatedUserId) ||
        typeof launchToken !== "string" || !farmSession.test(launchToken)) {
      res.status(401).json({ error: "FARM_SESSION_NOT_ACTIVE" });
      return;
    }
    if (authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "APP_TOKEN_MISMATCH" });
      return;
    }
    try {
      const owner = authenticatedUserId.toLowerCase();
      const verified = await readVerified?.(owner);
      if (verified?.ownerId === owner) {
        const { status, ...data } = projectMountainReadOnly(verified.snapshot);
        if (status === "ok") {
          res.json(verified.plantMode==="workshop"?{...data,plantEnabled:true,plantMode:"workshop"}:
            plantEnabled?.()?{...data,plantEnabled:true}:data);
          return;
        }
      }
    } catch {
      // Failed snapshot reads and malformed records are not evidence of zero progress.
    }
    res.status(503).json({ error: "MOUNTAIN_AUTHORITY_UNAVAILABLE" });
  });
}

const knownPlant=new Set(["MOUNTAIN_REQUEST_CONFLICT","MOUNTAIN_HISTORY_INCOMPLETE","MOUNTAIN_DISPLAY_REQUIRED","MOUNTAIN_SECOND_POT_REQUIRED"]);
export function mountFarmV2MountainPlant(router:IRouter,authority:{
 canPlant():boolean;plant(owner:string,requestId:string,species:number):Promise<unknown>;
}){
 router.post("/farm/v2/mountain/plant",async (req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const {authenticatedUserId,authenticatedAppId,launchToken}=res.locals;
  if(!authority.canPlant()){res.status(404).json({error:"MOUNTAIN_PLANT_CLOSED"});return;}
  if(typeof authenticatedUserId!=="string"||!ownerId.test(authenticatedUserId)||
     typeof launchToken!=="string"||!farmSession.test(launchToken)){
   res.status(401).json({error:"FARM_SESSION_NOT_ACTIVE"});return;
  }
  if(authenticatedAppId!=="qiankun-futian"){res.status(403).json({error:"APP_TOKEN_MISMATCH"});return;}
  const b=req.body as {species?:unknown;requestId?:unknown}|null;
  const requestId=req.get("x-request-id");
  if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).sort().join()!=="requestId,species"||
     Object.keys(req.query).length||!requestId||!ownerId.test(requestId)||b.requestId!==requestId||
     typeof b.species!=="number"||!Number.isInteger(b.species)||b.species<1||b.species>6){
   res.status(400).json({error:"MOUNTAIN_INPUT"});return;
  }
  try{
   const receipt=await authority.plant(authenticatedUserId.toLowerCase(),requestId.toLowerCase(),b.species);
   if(receipt&&typeof receipt==="object"&&!Array.isArray(receipt)){res.json(receipt);return;}
  }catch(error){
   if(error instanceof Error&&knownPlant.has(error.message)){res.status(409).json({error:error.message});return;}
  }
  res.status(503).json({error:"MOUNTAIN_PLANT_UNCONFIRMED"});
 });
}
