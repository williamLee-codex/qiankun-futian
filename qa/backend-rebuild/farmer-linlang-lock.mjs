import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
registerHooks({resolve(s,c,next){return next(s.startsWith('.')&&!/\.[a-z]+$/.test(s)?s+'.ts':s,c)}});
const {executeHistoricFarmerLandTransaction0051:run}=await import('../../artifacts/qiankun-farm/src/game/v2/historicFarmerLandTransaction0051.ts');
const {createEmptyFarmWarehouse}=await import('../../artifacts/qiankun-farm/src/game/v2/warehouseRuntime.ts');
const {stampLinlangYieldBatch,readLinlangYieldCarry}=await import('../../artifacts/qiankun-farm/src/game/v2/linlangYieldBonus.ts');
const {stampFarmHarvestBatch}=await import('../../artifacts/qiankun-farm/src/game/v2/farmHarvestCarry.ts');
const plantedAt=1797000000000, hour=3600000;
const land={landId:1,accessActive:true,lifecycle:'GROWING',plantedAt,maturesAt:plantedAt+4*hour,plantedQuantity:20};
const farmer={entitled:true,enabledByLand:{1:true}};
const historic={harvestCutoverMs:plantedAt-1,harvestSourceAt:()=>({planter:{harvest:0},formation:{harvest:0}}),growthAt:()=>4*hour};
for(const policy of [{},historic,{...historic,stampNewHarvestBatches:false}])for(const proof of [true,false]){
 const fresh=createEmptyFarmWarehouse();
 let warehouse={...fresh,seeds:{...fresh.seeds,1:60}};
 if(policy.harvestSourceAt) warehouse=stampFarmHarvestBatch(warehouse,land,0);
 if(proof)warehouse=stampLinlangYieldBatch(warehouse,1,plantedAt,8);
 const args={farmer,land,warehouse,now:plantedAt+13*hour,firstFarmEnteredAt:plantedAt-30*86400000,...policy, linlangYieldAt:()=>proof?4:8};
 const result=run(args);
 assert.equal(result.creditedHarvestQuantity,60);
 assert.equal(result.completedCycles,3);
 assert.equal(readLinlangYieldCarry(result.warehouse,1).hundredths,proof?80:0);
 assert.equal(result.warehouse.linlangYieldV1?.batchByLand?.[1],undefined);
 const repeat=run({...args,land:result.land,warehouse:result.warehouse});
 assert.equal(repeat.creditedHarvestQuantity,0);
 assert.equal(readLinlangYieldCarry(repeat.warehouse,1).hundredths,proof?80:0);
}
console.log('PASS farmer locked/missing sow proof, three offline cycles and unchanged-time replay, with and without historic enrollment');


// Exercise the actual no-history branch, with spies standing in for the engines.
// Pull only its expression so the test needs no API/DB packages or credentials.
const routeSource=readFileSync(new URL('../../artifacts/api-server/src/lib/farm-v2-gameplay.ts',import.meta.url),'utf8');
const fallback=routeSource.match(/: (readLinlangHarvestBatch\([\s\S]*?: executeFarmerLandTransaction\(args\));/);
assert.ok(fallback,'mounted no-history fallback must retain both validated and original paths');
const {readLinlangHarvestBatch}=await import('../../artifacts/qiankun-farm/src/game/v2/linlangYieldBonus.ts');
const select=new Function('warehouse','land','args','readLinlangHarvestBatch','executeHistoricFarmerLandTransaction0051','executeFarmerLandTransaction',
  'return '+fallback[1].replace('warehouse as LinlangYieldWarehouse','warehouse'));
for(const [stamp,expected] of [
  [undefined,'original'],
  [{plantedAt:plantedAt-1,halfPercentUnits:8},'original'],
  [{plantedAt,halfPercentUnits:0},'original'],
  [{plantedAt,halfPercentUnits:41},'original'],
  [{plantedAt,halfPercentUnits:1.5},'original'],
  [{plantedAt,halfPercentUnits:8},'historic'],
]){
  const args={farmer,land};
  const run=(engine)=>(actual)=>{assert.equal(actual,args);return engine;};
  assert.equal(select({linlangYieldV1:{batchByLand:{1:stamp}}},land,args,readLinlangHarvestBatch,run('historic'),run('original')),expected);
}
console.log('PASS mounted no-history fallback: absent, stale, zero, invalid and valid exact stamps');
