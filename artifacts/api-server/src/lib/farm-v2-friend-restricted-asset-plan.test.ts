import { expect,test } from "vitest";
import { planRestrictedFriendAssets } from "./farm-v2-friend-restricted-asset-plan";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
const id=(n:number)=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actorId=id(1),targetId=id(2);
const now=Date.parse("2026-12-17T09:00:00+08:00"), hour=3600000;
const stamp=(t:number)=>new Date(t).toISOString(), dayStart=startOfFarmDay(now);
const snapshot={
 actor:{warehouse:createEmptyFarmWarehouse(),pets:{}},
 target:{warehouse:createEmptyFarmWarehouse(),pets:{},farmer:{},entered:stamp(now-90*24*hour)},
 lands:[{user_id:targetId,land_id:2,lifecycle:"MATURE",access_active:true,planted_quantity:10,
   planted_at:stamp(now-6*hour),matures_at:stamp(now-2*hour),version:0}],
 farmers:{},
};
const args=(kind:"ASSIST"|"BORROW",count:number)=>({
 snapshot,claim:{actorId,targetId,kind,parentId:id(90),requestId:"test",dayStart,operationId:id(91),targetOperationId:id(92)},
 roster:{allowed:true,ownerId:actorId,friends:Array.from({length:count},(_,i)=>({id:id(2+i),farmerEligible:false}))},
 actorQualification:0,targetQualification:0,now,revisedSpiritRules:false,
});
test("restricted native patch requires the authoritative 30/50 thresholds before calculation",()=>{
 expect(()=>planRestrictedFriendAssets(args("ASSIST",29))).toThrow("CANDIDATE_CLOSED");
 expect(planRestrictedFriendAssets(args("ASSIST",30)).lands).toEqual([{id:2,version:0,remaining:0,credit:1,ownerCredit:10}]);
 expect(()=>planRestrictedFriendAssets(args("BORROW",49))).toThrow("CANDIDATE_CLOSED");
 expect(planRestrictedFriendAssets(args("BORROW",50)).lands).toEqual([{id:2,version:0,remaining:7,credit:3,ownerCredit:0}]);
});
test("restricted native patch rejects an unrelated plot and inconsistent paid qualification",()=>{
 const a=args("ASSIST",30);
 expect(()=>planRestrictedFriendAssets({...a,targetQualification:999})).toThrow("CANDIDATE_CLOSED");
 expect(()=>planRestrictedFriendAssets({...a,snapshot:{...snapshot,lands:[{...snapshot.lands[0],user_id:id(6)}]}})).toThrow("CANDIDATE_CLOSED");
});
