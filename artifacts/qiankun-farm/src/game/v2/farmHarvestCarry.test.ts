import { describe, expect, it } from 'vitest';
import { executeOwnerHarvestTransaction, executeSowTransaction, type FarmActionState } from './farmActionTransactions';
import { createInitialLandEntities } from './landRuntime';
import { createEmptyFarmWarehouse } from './warehouseRuntime';
import { createMissionState } from './missionRuntime';
import { PREMIUM_FORMATION_ID } from './formationCatalog';
import { workshopState, type WorkshopWarehouse } from './workshopRuntime';

const start = 1_802_000_000_000;
function setup(): FarmActionState {
  const stock = createEmptyFarmWarehouse();
  const warehouse: WorkshopWarehouse = {
    ...stock, seeds: {...stock.seeds, 1: 60, 2: 30},
    workshop: {...workshopState(stock),
      pots: [{id:'pot',species:4,grade:'黃',displayed:true,acquiredAt:start}],
      formations:[{id:PREMIUM_FORMATION_ID,expiresAt:null}],activeFormation:PREMIUM_FORMATION_ID},
  };
  return {land: createInitialLandEntities(new Set([1,2]))[0], warehouse, missions: createMissionState(start)};
}
function maturePart(state: FarmActionState, now: number, qty: number, enabled = true) {
  const planted = executeSowTransaction({state, now, additiveHarvest: enabled});
  return {...planted, land: {...planted.land, plantedQuantity: qty}};
}
const harvest = (state: FarmActionState, enabled = true) => executeOwnerHarvestTransaction({
  state, now: state.land.maturesAt!, firstFarmEnteredAt: start, additiveHarvest: enabled,
});

describe('authenticated harvest carry arithmetic', () => {
  it('credits 18 at 18.48, then converts accumulated hundredths on that same field', () => {
    const first = harvest(maturePart(setup(),start,3));
    expect(first.creditedQuantity).toBe(18);
    expect(first.harvestCarry).toEqual({landId:1,cropHundredths:1848,carryIn:0,carryOut:48,creditedQuantity:18});
    const second = harvest(maturePart(first,start+24*3600000,3));
    expect(second.harvestCarry).toMatchObject({carryIn:48,carryOut:96,creditedQuantity:18});
    const third = harvest(maturePart(second,start+2*24*3600000,3));
    expect(third.harvestCarry).toMatchObject({carryIn:96,carryOut:44,creditedQuantity:19});
    expect(third.warehouse.crops[1]).toBe(55);
  });
  it('does not move carry between fields, change the old crops, or turn a disabled flag on', () => {
    const old = harvest(maturePart(setup(),start,3,false));
    expect(old.creditedQuantity).toBe(24);
    expect(old.harvestCarry).toBeUndefined();
    const first = harvest(maturePart(setup(),start,3));
    const secondField = createInitialLandEntities(new Set([1,2]))[1];
    const second = harvest(maturePart({...first,land:secondField},start+24*3600000,3));
    expect(second.harvestCarry).toMatchObject({landId:2,carryIn:0,carryOut:48});
    const off = harvest(maturePart({...second,land:first.land},start+2*24*3600000,3),false);
    expect(off.harvestCarry).toBeUndefined();
    expect(off.warehouse.harvestSettlementV1?.carryByLand).toEqual({1:48,2:48});
  });
  it('uses the planter captured at sow, not a replacement installed just before harvest', () => {
    const planted = maturePart(setup(),start,3);
    const warehouse = {...planted.warehouse,workshop:{...workshopState(planted.warehouse),pots:[]}};
    const result = harvest({...planted,warehouse});
    expect(result.harvestCarry).toMatchObject({cropHundredths:1848});
  });
});

it("carries the same field through farmer catch-up, with planter at sow and formation at each harvest", async () => {
  const {executeFarmerLandTransaction}=await import("./farmerLandTransaction");
  const {createFarmerState}=await import("./farmerRuntime");
  const planted=maturePart(setup(),start,3);
  const mature=planted.land.maturesAt!;
  const active={...createFarmerState(),entitled:true};
  // Actual sow is already snapshotted; the later 2 farmer sowings use durable history.
  const result=executeFarmerLandTransaction({
    farmer:active,land:planted.land,warehouse:planted.warehouse,firstFarmEnteredAt:start,now:mature+2000,
    growthAt:()=>1000,harvestCutoverMs:start,
    harvestSourceAt:(_land,at)=>({planter:{growth:0,harvest:1},formation:{growth:0,harvest:at===mature+1000?0:15}}),
  });
  expect(result.completedCycles).toBe(3);
  expect(result.creditedHarvestQuantity).toBe(261); // floor(18.48 + 120.20 + 123.20)
  expect(result.warehouse.crops[1]).toBe(261);
  expect(result.warehouse.harvestSettlementV1?.carryByLand[1]).toBe(88);
  expect(result.harvestCarry).toMatchObject({landId:1,cropHundredths:26188,carryIn:0,carryOut:88,creditedQuantity:261});
});

it("credits the owner's fraction when a friend assists without moving the remainder to the friend", async () => {
  const {executeLockedAssistLandTransaction}=await import("./assistLandTransaction");
  const {createFriendInteractionState}=await import("./friendInteractionRuntime");
  const planted=maturePart({...setup(),land:createInitialLandEntities(new Set([1,2]))[1]},start,3);
  const now=planted.land.maturesAt!;
  const result=executeLockedAssistLandTransaction({
    interactionState:createFriendInteractionState(now),friendUid:"friend",now,mutualFriends:true,
    targetFarmerActive:false,land:planted.land,
    ownerWarehouse:planted.warehouse,helperWarehouse:createEmptyFarmWarehouse(),
    ownerFirstFarmEnteredAt:start,additiveHarvest:true,
  });
  expect(result.successful).toBe(true);
  expect(result.ownerWarehouse.harvestSettlementV1?.carryByLand[2]).toBe(48);
  expect(result.ownerWarehouse.crops[2]).toBe(18);
  expect(result.helperWarehouse.harvestSettlementV1).toBeUndefined();
  expect(result.helperWarehouse.crops[2]).toBe(2);
});

it("adds the frozen friend percentage to the original quantity, not to the multiplied result",()=>{
 const original=setup();
 const planted=executeSowTransaction({state:original,now:start,friendshipPercent:1,additiveHarvest:true});
 const partial={...planted,land:{...planted.land,plantedQuantity:3}};
 const r=harvest(partial);
 expect(r.harvestCarry).toMatchObject({cropHundredths:1851,carryIn:0,carryOut:51,creditedQuantity:18});
 expect(harvest(maturePart(original,start,3)).harvestCarry?.cropHundredths).toBe(1848);
});

it("uses the same frozen friend percentage if the harvested crop is assisted",async()=>{
 const {executeLockedAssistLandTransaction}=await import("./assistLandTransaction");
 const {createFriendInteractionState}=await import("./friendInteractionRuntime");
 const state={...setup(),land:createInitialLandEntities(new Set([1,2]))[1]};
 const planted=executeSowTransaction({state,now:start,friendshipPercent:2,additiveHarvest:true});
 const now=planted.land.maturesAt!;
 const result=executeLockedAssistLandTransaction({
  interactionState:createFriendInteractionState(now),friendUid:"friend",now,mutualFriends:true,targetFarmerActive:false,
  land:{...planted.land,plantedQuantity:3},ownerWarehouse:planted.warehouse,helperWarehouse:createEmptyFarmWarehouse(),
  ownerFirstFarmEnteredAt:start,additiveHarvest:true,
 });
 expect(result.ownerWarehouse.harvestSettlementV1?.carryByLand[2]).toBe(54);
});

it("stamps live automatic sowing and later credits its verified friend bonus without guessing old friend counts",async()=>{
 const {executeFarmerLandTransaction}=await import("./farmerLandTransaction");
 const {createFarmerState}=await import("./farmerRuntime");
 const {warehouse,land}=setup();
 const active={...createFarmerState(),entitled:true};
 const historicalSources=()=>({planter:{growth:0,harvest:1},formation:{growth:20,harvest:15}});
 const initial=executeFarmerLandTransaction({farmer:active,warehouse,land,firstFarmEnteredAt:start,now:start,
  friendshipPercentNow:1,harvestCutoverMs:start,growthAt:()=>12_000_000,harvestSourceAt:historicalSources});
 expect(initial.land.maturesAt).toBe(start+Math.ceil(14_400_000*100/121));
 expect(initial.warehouse.harvestSettlementV1?.batchByLand[1]).toMatchObject({friendshipPercent:1});
 const mature=initial.land.maturesAt!;
 const settled=executeFarmerLandTransaction({farmer:active,warehouse:initial.warehouse,
  land:{...initial.land,plantedQuantity:3},firstFarmEnteredAt:start,now:mature+1000,
  friendshipPercentNow:9,harvestCutoverMs:start,growthAt:()=>12_000_000,harvestSourceAt:historicalSources});
 expect(settled.harvestCarry?.cropHundredths).toBe(1851);
 // The next replayed batch actually started before now, so the new friend count
 // cannot be backdated when Core has no historical receipt for that time.
 expect(settled.warehouse.harvestSettlementV1?.batchByLand[1]?.friendshipPercent).toBeUndefined();
});

it("adds an active spirit's original-quantity yield once alongside friend and other rates",()=>{
 const planted=executeSowTransaction({state:setup(),now:start,friendshipPercent:1,additiveHarvest:true});
 const state={...planted,land:{...planted.land,plantedQuantity:3}};
 const settle=(spiritHarvestPercent:10|15)=>executeOwnerHarvestTransaction({
  state,firstFarmEnteredAt:start,now:state.land.maturesAt!,additiveHarvest:true,spiritHarvestPercent,
 });
 expect(settle(10).harvestCarry).toMatchObject({cropHundredths:1881,carryOut:81,creditedQuantity:18});
 expect(settle(15).harvestCarry).toMatchObject({cropHundredths:1896,carryOut:96,creditedQuantity:18});
});
