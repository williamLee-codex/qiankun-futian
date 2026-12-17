const actual=`      for (const landId of plan.harvest) {
        const result = executeOwnerHarvestTransaction({
          state: {land: lands.get(landId), warehouse, missions},
          firstFarmEnteredAt: player.firstFarmEnteredAt.getTime(),
          now,
        });
        lands.set(landId, result.land);
        warehouse = result.warehouse;
        missions = result.missions;
        changed.add(landId);
      }

`;
const assert=require('node:assert/strict'),fs=require('node:fs');
const archive=fs.readFileSync(process.env.ARCHIVE,'utf8'), a=archive.indexOf('      const rankings =',archive.indexOf('async function runFarmV2QuickAction('));
const b=archive.indexOf('      const sow =',a);assert.ok(a>0&&b>a);
async function run(body,plan,old) {
 const trace=[];
 const f=new Function('trace','ids','return (async()=>{const plan={harvest:ids};const tx={}, input={userId:"owner",requestId:"req"};const player={petState:{},effectivePaidCrystals:799,firstFarmEnteredAt:new Date(1)};const now=2, lands=new Map(ids.map(landId=>[landId,{landId,plantedAt:3}])),changed=new Set();let warehouse={prior:0},missions=0;const readCurrentFarmSpiritYield=async()=>{trace.push(["spirit"]);return 15};const currentFarmSpiritQualification=()=>799;const isFarmHarvestBatchStamped=(_,id)=>id===2;const executeOwnerHarvestTransaction=x=>{trace.push(["settle",x.state.land.landId,x.state.warehouse.prior,x.fixedSpiritYieldPercent,x.additiveHarvest]);return {land:x.state.land,warehouse:{prior:x.state.warehouse.prior+5},missions:x.state.missions+1,creditedQuantity:5,newcomerExtraQuantity:2,harvestCarry:x.additiveHarvest?{creditedQuantity:5}:undefined}};const redeemArmedDouble=async(_,p)=>{trace.push(["double",p.requestId,p.landId]);return {warehouse:{prior:p.warehouse.prior+3},bonus:3}};const addWholeHarvestToReceipt=(r,n)=>({creditedQuantity:r.creditedQuantity+n});const settledHarvestRank=(...x)=>x;'+body+';return {warehouse,missions,changed:[...changed],carry:typeof harvestCarry==="undefined"?[]:harvestCarry,rank:typeof rankings==="undefined"?[]:rankings};})()');
 return {...await f(trace,plan),trace};
}
(async()=>{
const old=await run('const changedUnused=0;'+archive.slice(a,b),[2,6],true), current=await run(actual,[2,6],false);
assert.deepEqual(old.trace,[["spirit"],["settle",2,0,15,true],["double","req",2],["settle",6,8,15,false],["double","req",6]]);
assert.deepEqual(current.trace,[["settle",2,0,undefined,undefined],["settle",6,5,undefined,undefined]]);
assert.deepEqual(old.carry,[{creditedQuantity:8}]);assert.deepEqual(current.carry,[]);
assert.deepEqual(old.rank.map(x=>[x[1],x[3],x[5],x[6]]),[['req','quick:2',8,2],['req','quick:6',8,2]]);
assert.equal(current.rank.length,0);
const only6=await run(archive.slice(a,b),[6],true);assert.equal(only6.trace.some(q=>q[0]==='spirit'),false);
console.log('Confirmed 0051 per-land quick carry, evolving double receipt, distinct parts under same request, and field-six-only history skip; missing in 830a.');
})().catch(e=>{console.error(e);process.exitCode=1});

const {coordinateQuickFarmV2Harvest0051}=(()=>{
 const ts=require(process.env.TS),path=require('path');
 const src=fs.readFileSync(path.join(process.env.QA,'artifacts/api-server/src/lib/farm-v2-quick-harvest-0051.ts'),'utf8');
 const mod={exports:{}};
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.deepEqual(js.diagnostics,[]);
 const deps=(name)=>{
  if(name.includes('double-harvest'))return {redeemArmedDouble:(tx,input,env)=>env.FARM_V2_TALISMAN_ENABLED==='1'?tx.double(input):{warehouse:input.warehouse,bonus:0}};
  if(name.includes('harvest-input'))return {isFarmHarvestBatchStamped:(_,id)=>id===2};
  if(name.includes('farmHarvestCarry'))return {addWholeHarvestToReceipt:(r,n)=>({creditedQuantity:r.creditedQuantity+n})};
  throw Error(name);
 };
 new Function('require','module','exports',js.outputText)(deps,mod,mod.exports);
 return mod.exports;
})();
async function recover(ids,enabled){
 const trace=[];
 const out=await coordinateQuickFarmV2Harvest0051({double:async p=>{trace.push(["double",p.requestId,p.landId]);return {warehouse:{prior:p.warehouse.prior+3},bonus:3}}},{
 userId:"owner",requestId:"req",now:2,firstFarmEnteredAt:1,harvest:ids,lands:new Map(ids.map(landId=>[landId,{landId,plantedAt:3}])),warehouse:{prior:0},missions:0},{
 readFixedYield:async()=>{trace.push(["spirit"]);return 15},
 settle:x=>{trace.push(["settle",x.state.land.landId,x.state.warehouse.prior,x.fixedSpiritYieldPercent,x.additiveHarvest]);return {land:x.state.land,warehouse:{prior:x.state.warehouse.prior+5},missions:x.state.missions+1,creditedQuantity:5,newcomerExtraQuantity:2,harvestCarry:x.additiveHarvest?{creditedQuantity:5}:undefined}},
 settledRank:x=>[x.userId,x.requestId,x.occurredAt,x.part,x.landId,x.creditedQuantity,x.newcomerExtraQuantity]
 },enabled?{FARM_V2_TALISMAN_ENABLED:'1'}:{});
 return {warehouse:out.warehouse,missions:out.missions,changed:[...out.changed],carry:out.harvestCarry,rank:out.rankings,trace};
}
(async()=>{
 const block=archive.slice(a,b);
 let count=0;
 for(const ids of [[],[2],[6],[2,6],[6,2],[1,2,6]])for(const enabled of [false,true]){
  const old=await run(enabled?block:block.replace('const doubled = await redeemArmedDouble(tx, { actorId: input.userId, requestId: input.requestId, landId, warehouse: result.warehouse });','const doubled = {warehouse:result.warehouse,bonus:0};'),ids,true);
  assert.deepEqual(await recover(ids,enabled),old);count++;
 }
 console.log(count+' archive vs coordinator trace/receipt cases; no endpoint, SQL or production connection');
})().catch(e=>{console.error(e);process.exitCode=1});
