const assert=require('node:assert/strict'), path=require('node:path'),esbuild=require(process.env.ESBUILD_PATH || 'esbuild');
const base=process.env.FARM_SOURCE_DIR || path.resolve(__dirname,'../../artifacts/qiankun-farm');
(async()=>{
 const result=await esbuild.build({stdin:{contents:`import {friendCapacityFromDisplay,lingyunFromDisplay} from './src/game/v2/potDisplayRuntime'; import {workshopPublicState,workshopState} from './src/game/v2/workshopRuntime'; import {createEmptyFarmWarehouse} from './src/game/v2/warehouseRuntime'; export {friendCapacityFromDisplay,lingyunFromDisplay,workshopPublicState,workshopState,createEmptyFarmWarehouse};`,resolveDir:base,sourcefile:'test-capacity.ts',loader:'ts'},bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent'});
 const mod={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,require);
 const {friendCapacityFromDisplay,lingyunFromDisplay,workshopPublicState,workshopState,createEmptyFarmWarehouse}=mod.exports;
 const grades=['黃','玄','地','天','仙','神'],caps=[35,40,45,50,60,80];
 for(let i=0;i<6;i++){
  const slots={1:{speciesLandId:1,grade:'神'},3:{speciesLandId:3,grade:grades[i]},6:{speciesLandId:6,grade:'神'}};
  assert.equal(friendCapacityFromDisplay({slots}),caps[i]);const w=createEmptyFarmWarehouse();
  w.workshop={...workshopState(w),pots:Object.values(slots).map((p,j)=>({id:'p'+j,species:p.speciesLandId,grade:p.grade,displayed:true,acquiredAt:1}))};
  assert.equal(workshopPublicState(w).friendCapacity,caps[i]);assert.equal(workshopPublicState(w).lingyun,lingyunFromDisplay({slots}));
 }
 const all={slots:Object.fromEntries([1,2,3,4,5,6].map(n=>[n,{speciesLandId:n,grade:'神'}]))};assert.equal(friendCapacityFromDisplay(all),80);assert.equal(lingyunFromDisplay(all),120);
 assert.equal(friendCapacityFromDisplay({slots:{6:{speciesLandId:6,grade:'神'}}}),30);console.log('PASS six red ginseng grades, other species no capacity effect, all god-grade aura 120 unchanged');
})().catch(e=>{console.error(e.message);process.exit(1)});