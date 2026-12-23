import {expect,it,vi} from "vitest";
import {makeBorrowAllPlan,runBorrowAllPlan} from "./farm-v2-borrow-all";
import {planRestrictedFriendAssets} from "./farm-v2-friend-restricted-asset-plan";
import {bindProductionFriendBatchChild} from "./farm-friend-production-binder.mjs";
import {createEmptyFarmWarehouse} from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import {startOfFarmDay} from "../../../qiankun-farm/src/game/v2/timeRuntime";
const id=(n:number)=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const actorId=id(1),targetId=id(2),requestId=id(80);
const now=Date.now(),dayStart=startOfFarmDay(now),kind="ASSIST" as const;
const roster={allowed:true,ownerId:actorId,friends:Array.from({length:50},(_,i)=>({id:id(i+2),farmerEligible:i===0}))};
const plan=makeBorrowAllPlan({actorId,requestId,now,verifiedRoster:roster,kind});
const choice={actorId,targetId,kind,parentId:requestId,requestId:"native",dayStart,operationId:id(91),targetOperationId:id(92)};
it("active farmer after locked membership check returns a native empty patch with no asset, cooldown or counter change",()=>{
 const snapshot={actor:{warehouse:createEmptyFarmWarehouse(),pets:{}},
  target:{warehouse:createEmptyFarmWarehouse(),pets:{},farmer:{enabledByLand:{1:true,2:true,3:true,4:true,5:true,6:true}},entered:new Date(now-864000000).toISOString()},
  farmers:{[targetId]:{enabledByLand:{1:true,2:true,3:true,4:true,5:true,6:true}}},lands:[{user_id:targetId,land_id:2,lifecycle:"MATURE",access_active:true,planted_quantity:10,planted_at:new Date(now-21600000).toISOString(),matures_at:new Date(now-7200000).toISOString(),version:0}]};
 const a={snapshot,claim:choice,roster,actorQualification:0,targetQualification:999,now,revisedSpiritRules:false};
 const original=JSON.stringify(snapshot);
 const patch=planRestrictedFriendAssets(a);
 expect(patch.lands).toEqual([]);
 expect(patch.interaction.assistSuccessCount).toBe(0);
 expect(patch.interaction.assistCooldownUntilByFriend).toEqual({});
 expect(JSON.stringify(snapshot)).toBe(original);
 expect(()=>planRestrictedFriendAssets({...a,roster:{...roster,friends:roster.friends.slice(1,29)}})).toThrow();
});
it("a durable batch never reports or checkpoints a thrown post-registration business skip; it starts no second child",async()=>{
 const borrow=vi.fn(async()=>{throw Error("TARGET_FARMER_ACTIVE")});
 const checkpoint=vi.fn();
 const result=await runBorrowAllPlan({actorId,requestId,savedPlan:plan,now:()=>now,borrow,lookupReceipt:async()=>null,checkpoint});
 expect(result).toEqual({status:"pending",successful:0,skipped:0,pending:50});expect(borrow).toHaveBeenCalledTimes(1);expect(checkpoint).not.toHaveBeenCalled();
});
it("an old journal with one false skip cannot advance beyond the missing receipt",async()=>{
 const borrow=vi.fn();
 const result=await runBorrowAllPlan({actorId,requestId,savedPlan:plan,now:()=>now,borrow,lookupReceipt:async()=>null,progress:{successful:0,skipped:1}});
 expect(result).toEqual({status:"pending",successful:0,skipped:0,pending:50});expect(borrow).not.toHaveBeenCalled();
});
it("even a known business rejection or missing Begin response after registration remains pending until native settled receipt",async()=>{
 const child=plan.targets[0],a={actorId,...child,expectedFarmDayStart:dayStart};
 let opened=false;const register=vi.fn(async(p:any)=>{opened=true;return {...p,operationId:id(91),targetOperationId:id(92),created:true}});
 const begin=vi.fn(async()=>{throw Error("TARGET_FARMER_ACTIVE")});
 const ports:any={verifyRuntime:async()=>true,verifyCoreLaunch:async()=>({actorId,appId:"qiankun-futian"}),deriveChildId:()=>child.requestId,
  readPair:async()=>null,registerHeldChild:register,beginRosterHeldChild:begin,
  verifyAndPersistHeldGrant:vi.fn(),runAssetTransaction:vi.fn(),settleHeldChild:vi.fn(),recordCommittedEnd:vi.fn()};
 const bound=await bindProductionFriendBatchChild({actorId,requestId,kind,launchToken:"fvs1."+"a".repeat(43)},ports);
 await expect(bound.mutateHeldChild(a,async()=>roster)).rejects.toThrow("RECOVERY_REQUIRED");
 expect(opened).toBe(true);expect(ports.runAssetTransaction).not.toHaveBeenCalled();expect(ports.settleHeldChild).not.toHaveBeenCalled();
});
