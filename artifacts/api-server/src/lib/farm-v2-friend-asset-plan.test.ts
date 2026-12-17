import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { expect, test } from "vitest";
import { calculateFriendAssets, createFriendAssetPatch } from "./farm-v2-friend-asset-plan";
import { createFriendInteractionState } from "../../../qiankun-farm/src/game/v2/friendInteractionRuntime";
const now = Date.parse("2026-12-17T09:00:00+08:00");
const hour = 3600000;
const targetId = "55222222-aaaa-4aaa-8222-111111111111";
const rows = [1,2,4,6].map((landId)=>({
  userId:targetId,landId,lifecycle:"MATURE",accessActive:true,plantedQuantity:10,
  plantedAt:new Date(now-6*hour),maturesAt:new Date(now-2*hour),version:0,
}));
const warehouse = createEmptyFarmWarehouse();
const base = {
  targetId, oneClick:true, landId:0, rows, now,
  actorQualification:0,targetQualification:0,actorPetState:{},targetPetState:{},
  dailyLimit:30, targetFarmerActive:false, actorWarehouse:warehouse, ownerWarehouse:warehouse,
  interactionState:createFriendInteractionState(now),
  ownerFirstFarmEnteredAt: new Date(now-90*24*hour),
  revisedSpiritRules:false, random:()=>.99,
};
test("restricted settlement uses the existing assist asset calculation without mutating input",()=>{
 const plan=calculateFriendAssets({...base,kind:"ASSIST"});
 expect(plan.changedLands.map((x)=>x.landId)).toEqual([1,2]);
 expect(plan.actorNext.crops).toEqual({...warehouse.crops,1:1,2:1});
 expect(plan.ownerNext.crops).toEqual({...warehouse.crops,1:10,2:10});
 expect(plan.nextInteractions.assistSuccessCount).toBe(1);
 expect(warehouse.crops).toEqual(createEmptyFarmWarehouse().crops);
 expect(rows.map(x=>x.plantedQuantity)).toEqual([10,10,10,10]);
});
test("same snapshot only borrows from qualifying land and does not change target inventory",()=>{
 const plan=calculateFriendAssets({...base,kind:"BORROW"});
 expect(plan.changedLands.map((x)=>x.landId)).toEqual([2]);
 expect(plan.actorNext.crops).toEqual({...warehouse.crops,2:3});
 expect(plan.changedLands[0].plantedQuantity).toBe(7);
 expect(plan.ownerNext.crops).toEqual(warehouse.crops);
 expect(plan.nextInteractions.borrowSuccessCount).toBe(1);
});

test("scoped SQL receives only explicitly changed land versions, crop deltas and the daily receipt state",()=>{
 const input={...base,kind:"ASSIST" as const};
 const plan=calculateFriendAssets(input);
 const patch=createFriendAssetPatch(plan,input);
 expect(patch.lands).toEqual([
  {id:1,version:0,remaining:0,credit:1,ownerCredit:10},
  {id:2,version:0,remaining:0,credit:1,ownerCredit:10},
 ]);
 expect(patch.interaction.assistCooldownUntilByFriend[targetId]).toBe(now+24*hour);
 expect(Object.keys(patch).sort()).toEqual(["interaction","lands"]);
 expect(()=>createFriendAssetPatch(plan,{...input,rows:input.rows.slice(1)})).toThrow("FARM_FRIEND_QA_ASSET_PLAN_INVALID");
});
