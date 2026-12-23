import {randomInt} from "node:crypto";
import { calculateFriendAssets, createFriendAssetPatch } from "./farm-v2-friend-asset-plan";
import { oneClickDailyLimit, verifiedOneClickCoreRoster } from "./farm-v2-friend-one-click-roster";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
import { createFriendInteractionState } from "../../../qiankun-farm/src/game/v2/friendInteractionRuntime";
import { isFarmerActiveOnAnyLand } from "../../../qiankun-farm/src/game/v2/farmerInteractionBridge";
import { workshopState,type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import type { FarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import type { CandidateAssetScope } from "./farm-v2-friend-authority";

type Land = {user_id:string; land_id:number; lifecycle:string;access_active:boolean;planted_quantity:number;
 planted_at:string|null;matures_at:string|null;version:number};
type Snapshot = {
 actor:{warehouse:WorkshopWarehouse;pets:unknown};
 target:{warehouse:WorkshopWarehouse;pets:unknown;farmer:FarmerState;entered:string|null};
 lands:Land[]; farmers:Record<string,unknown>;
};
export function planRestrictedFriendAssets(p:{snapshot:unknown;claim:Readonly<CandidateAssetScope>;roster:unknown;
 actorQualification:number;targetQualification:number;now:number;revisedSpiritRules:boolean}){
 const closed=()=>{throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");};
 const {claim,now,targetQualification,actorQualification}=p;
 if(startOfFarmDay(now)!==claim.dayStart)throw new Error("BORROW_ALL_FARM_DAY_ROLLED");
 const s=p.snapshot as Snapshot|null;
 if(!s?.actor?.warehouse||!s.target?.warehouse||!s.target.farmer||!s.farmers||
    typeof s.farmers!=="object"||Array.isArray(s.farmers)||!Array.isArray(s.lands)||
    s.lands.length>5||s.lands.some(l=>l.user_id!==claim.targetId))return closed();
 const roster=verifiedOneClickCoreRoster(p.roster,claim.actorId,claim.targetId);
 if(roster.length<(claim.kind==="ASSIST"?30:50)||
    roster.find(x=>x.id===claim.targetId)?.farmerEligible!==(targetQualification>=999))return closed();
 const active=isFarmerActiveOnAnyLand({...s.target.farmer,entitled:targetQualification>=999,
   enabledByLand:s.target.farmer.enabledByLand??{1:true,2:true,3:true,4:true,5:true,6:true}});

 const dailyLimit=oneClickDailyLimit(roster,new Map(Object.entries(s.farmers)));
 const actorWarehouse=s.actor.warehouse, ownerWarehouse=s.target.warehouse;
 const dates=(x:string|null)=>x===null?null:new Date(x);
 const rows=s.lands.map((r)=>({userId:r.user_id,landId:r.land_id,lifecycle:r.lifecycle,accessActive:r.access_active,
  plantedQuantity:r.planted_quantity,plantedAt:dates(r.planted_at),maturesAt:dates(r.matures_at),version:r.version}));
 const input={targetId:claim.targetId,kind:claim.kind,oneClick:true,landId:0,rows,now,actorQualification,targetQualification,
  actorPetState:s.actor.pets,targetPetState:s.target.pets,dailyLimit,targetFarmerActive:active,actorWarehouse,ownerWarehouse,
  ownerFirstFarmEnteredAt:dates(s.target.entered),interactionState:workshopState(actorWarehouse).friendInteractions??createFriendInteractionState(now),
  revisedSpiritRules:p.revisedSpiritRules,random:()=>randomInt(0,0x100000000)/0x100000000};
 // These business rejections follow the authoritative locked snapshot and
 // roster check above. Persist an empty native patch rather than throwing
 // after Core Begin. The SQL commits the exact unsuccessful receipt, without
 // altering land, inventory or counters; it still needs independent Core End.
 if(active)return {lands:[],interaction:input.interactionState};
 try{return createFriendAssetPatch(calculateFriendAssets(input),input);}
 catch(error){
   if(error instanceof Error&&[
     ...(claim.kind==="BORROW"?["BORROW_DAILY_LIMIT","BORROW_FRIEND_COOLDOWN"]:["ASSIST_DAILY_LIMIT","ASSIST_FRIEND_COOLDOWN"])
   ].includes(error.message))return {lands:[],interaction:input.interactionState};
   throw error;
 }
}
