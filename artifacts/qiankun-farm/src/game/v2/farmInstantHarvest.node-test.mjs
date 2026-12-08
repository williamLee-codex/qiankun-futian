import test from 'node:test';
import assert from 'node:assert/strict';
import {planFarmInstantHarvest, INSTANT_HARVEST_WINDOW_MS as fourHours} from './farmInstantHarvest.ts';
const now=1_800_000_000_000;
const land={landId:6,lifecycle:'GROWING',accessActive:true,plantedQuantity:6,plantedAt:now-60_000,maturesAt:now+fourHours};
test('the exact four-hour boundary (and 1ms left) finishes the crop',()=>{
 assert.deepEqual(planFarmInstantHarvest(land,now),{kind:'harvest'});
 assert.deepEqual(planFarmInstantHarvest({...land,maturesAt:now+1},now),{kind:'harvest'});
});
test('one millisecond beyond four hours shifts only the deadline',()=>{
 const plot={...land,maturesAt:now+fourHours+1};
 assert.deepEqual(planFarmInstantHarvest(plot,now),{kind:'accelerate',maturesAt:now+1});
 assert.deepEqual(plot,{...land,maturesAt:now+fourHours+1});
});
test('never includes overdue, mature, empty or locked plots',()=>{
 for(const p of [{maturesAt:now},{maturesAt:now-1},{maturesAt:null},{lifecycle:'MATURE'},{lifecycle:'EMPTY'},{plantedAt:null},{plantedQuantity:0},{accessActive:false}])
  assert.equal(planFarmInstantHarvest({...land,...p},now),null);
});
test('uses authoritative sub-millisecond database timing instead of rounded JS dates',()=>{
 assert.equal(planFarmInstantHarvest(land,now,fourHours+0.001)?.kind,'accelerate');
 assert.equal(planFarmInstantHarvest({...land,maturesAt:now},now,0.001)?.kind,'harvest');
});