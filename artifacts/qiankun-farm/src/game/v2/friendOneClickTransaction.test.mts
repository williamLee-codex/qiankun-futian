import assert from 'node:assert/strict';
import {test} from 'vitest';
import {selectOneClickBorrowLands,executeOneClickAssistTransaction,executeOneClickBorrowTransaction} from './friendOneClickTransaction.ts';
import {createFriendInteractionState} from './friendInteractionRuntime.ts';
import type {FarmLandEntity} from './landRuntime.ts';
import type {FarmWarehouse} from './warehouseRuntime.ts';

const now=Date.parse('2026-12-14T09:00+08:00'), ago=60*60_000;
const land=(landId:number,plantedQuantity:number,maturesAt:number,phase='MATURE')=>({landId,plantedQuantity,maturesAt,lifecycle:phase,plantedAt:maturesAt-ago}) as FarmLandEntity;
const warehouse=()=>({crops:{},seeds:{}} as FarmWarehouse);
const shared=()=>({interactionState:createFriendInteractionState(now),friendUid:'friend',now,mutualFriends:true,targetFarmerActive:false,authoritativeDailyLimit:8});
const pets={tingActive:false,qilinActive:false,suanniActive:false};

test('借運限2–5田，按成熟庫存×金幣率比較，同分田序小且滿60分鐘才選',()=>{
 const lands=[land(1,500,now-ago),land(6,999,now-ago),land(4,5,now-ago),land(5,3,now-ago+1),land(3,10,now-ago),land(2,18,now-ago),land(3,10,now-ago)];
 assert.deepEqual(selectOneClickBorrowLands(lands,now).map(x=>x.landId),[3,2,4]);
 assert.deepEqual(selectOneClickBorrowLands([land(2,15,now-ago),land(3,8,now-ago)],now).map(v=>v.landId),[3,2]);
});
test('借運真實運算沿用既有30%及阻擋：動態上限>5時成功，麒麟阻擋不加次',()=>{
 const input={...shared(),interactionState:{...shared().interactionState,borrowSuccessCount:5},lands:[land(2,15,now-ago),land(3,8,now-ago)],pets,rng:{next:()=>.99},borrowerWarehouse:warehouse()};
 const r=executeOneClickBorrowTransaction(input);
 assert.equal(r.successful,true);assert.equal(r.interactionState.borrowSuccessCount,6);assert.equal(r.borrowerWarehouse.crops[3],3);
 assert.equal(r.lands.find(x=>x.landId===3)?.plantedQuantity,5);
 const blocked=executeOneClickBorrowTransaction({...input,pets:{...pets,qilinActive:true},rng:{next:()=>0}});
 assert.equal(blocked.successful,false);assert.equal(blocked.interactionState.borrowSuccessCount,5);
 assert.throws(()=>executeOneClickBorrowTransaction({...input,authoritativeDailyLimit:5}),/BORROW_DAILY_LIMIT/);
});
test('協收含1–5田，成熟即可，全批只記一次，地主全部取得、助手逐田沿用既有獎勵',()=>{
 const input={...shared(),lands:[land(1,9,now),land(2,11,now),land(3,30,now+1),land(5,6,now-ago),land(6,50,now-ago)],ownerWarehouse:warehouse(),helperWarehouse:warehouse(),ownerFirstFarmEnteredAt:now-90*24*ago};
 const r=executeOneClickAssistTransaction(input);
 assert.deepEqual(r.changedLands.map(x=>[x.landId,x.lifecycle,x.plantedQuantity]),[[1,'EMPTY',0],[2,'EMPTY',0],[5,'EMPTY',0]]);
 assert.deepEqual(r.ownerWarehouse.crops,{1:9,2:11,5:6});assert.deepEqual(r.helperWarehouse.crops,{1:1,2:2,5:1});
 assert.equal(r.interactionState.assistSuccessCount,1);assert.equal(r.interactionState.borrowSuccessCount,0);
 assert.throws(()=>executeOneClickAssistTransaction({...input,interactionState:r.interactionState,now:now+23*ago}),/ASSIST_FRIEND_COOLDOWN/);
 assert.equal(executeOneClickAssistTransaction({...input,interactionState:r.interactionState,now:now+24*ago}).successful,true);
});
test('沒有符合時不扣次，同朋友的借運冷卻不阻擋協收；資料不可用即停',()=>{
 const s=shared();
 const r=executeOneClickAssistTransaction({...s,lands:[land(1,1,now+1),land(6,10,now)],ownerWarehouse:warehouse(),helperWarehouse:warehouse(),ownerFirstFarmEnteredAt:null});
 assert.equal(r.successful,false);assert.equal(r.interactionState.assistSuccessCount,0);
 const eligible={...s,interactionState:{...s.interactionState,borrowCooldownUntilByFriend:{friend:now+24*ago}},lands:[land(1,1,now)],ownerWarehouse:warehouse(),helperWarehouse:warehouse(),ownerFirstFarmEnteredAt:null};
 assert.equal(executeOneClickAssistTransaction(eligible).successful,true);
 assert.throws(()=>executeOneClickAssistTransaction({...eligible,authoritativeDailyLimit:NaN}),/FRIEND_DAILY_LIMIT_UNVERIFIED/);
 assert.throws(()=>executeOneClickAssistTransaction({...eligible,authoritativeDailyLimit:0}),/ASSIST_DAILY_LIMIT/);
});
