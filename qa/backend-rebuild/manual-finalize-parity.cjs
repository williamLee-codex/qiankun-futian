const ts=require(process.env.TS),fs=require('fs'),p=require('path'),a=require('assert/strict');
const cache=new Map;const sql=(strings,...args)=>({text:strings.join('?'),args});
function get(f){if(cache.has(f))return cache.get(f).exports;const m={exports:{}};cache.set(f,m); const {outputText}=ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});new Function('require','module','exports',outputText)(n=>n==='drizzle-orm'?{sql}:n.startsWith('.')?get(p.resolve(p.dirname(f),n+'.ts')):require(n),m,m.exports);return m.exports;}
const lib=p.join(process.env.QA,'artifacts/api-server/src/lib');
const {finalizeFarmV2ManualHarvest0051:next}=get(p.join(lib,'farm-v2-manual-finalize-0051.ts'));
const {redeemArmedDouble}=get(p.join(lib,'farm-v2-double-harvest-receipt.ts'));
const {addWholeHarvestToReceipt}=get(p.join(process.env.QA,'artifacts/qiankun-farm/src/game/v2/farmHarvestCarry.ts'));
const s=fs.readFileSync(process.env.EXACT,'utf8'), k=s.indexOf('async function harvestFarmV2Land('), i=s.indexOf('      const doubled =',k), j=s.indexOf('\n    }\n  });',i);
a.ok(i>k&&j>i); const old=new Function('tx','input','now','landRow','result','redeemArmedDouble','farmV2LandEntityToPersistence','farmV2LandTable','farmV2PlayerStateTable','sql','attachRankEarnings','settledHarvestRank','addWholeHarvestToReceipt','return (async()=>{'+s.slice(i,j)+'})()');
const now=new Date(1797000000000), values={userId:'synthetic',requestId:'one',landId:2,now,lockedVersion:4};
const mk=(trace,updated,bonus)=>({execute:async q=>{trace.push(['sql',q.args]);return {rows:[{bonus}]}},update:table=>({set:(values)=>({where:()=>table==='land'?{returning:()=>{trace.push(['land',values.version]);return Array.from({length:updated},()=>({version:values.version}));}}:(()=>{trace.push(['player',values.warehouseState,values.missionState,values.updatedAt]);})()})})});
const run=async f=>{try{return await f()}catch(e){return e.message}};
(async()=>{let cases=0;for(const env of [{},{FARM_V2_TALISMAN_ENABLED:'1'}])for(const carry of [false,true])for(const bonus of [0,3,-1])for(const updates of [0,1]){
 const fixture={land:{landId:2},warehouse:{crops:{2:10}},missions:{a:1},creditedQuantity:10,newcomerExtraQuantity:4,...(carry?{harvestCarry:{landId:2,cropHundredths:1000,carryIn:0,carryOut:0,creditedQuantity:10}}:{})};
 const left=[],right=[];
 const rank=trace=>x=>{trace.push(['rank',x]);return x};
 const aold=await run(()=>old(mk(left,updates,bonus),values,now,{version:4},fixture,(tx,args)=>redeemArmedDouble(tx,args,env),()=>({}),'land','player',sql,(result,e)=>({result,evidence:e[0]}),(userId,requestId,occurredAt,part,landId,creditedQuantity,newcomerExtraQuantity)=>rank(left)({userId,requestId,occurredAt,part,landId,creditedQuantity,newcomerExtraQuantity}),addWholeHarvestToReceipt));
 const anew=await run(()=>next(mk(right,updates,bonus),{...values,settled:fixture},{
 writeLand:async(_,v)=>{right.push(['land',v+1]);return updates},writePlayer:async(...args)=>{right.push(['player',...args]);}},rank(right),env));
 a.deepEqual(anew,aold);a.deepEqual(right,left);cases++;
 }
 const missing=await run(()=>next({execute(){throw Error('unexpected SQL')}},{...values,settled:{land:{landId:2},creditedQuantity:3}},{}));a.equal(missing,'FARM_0051_HARVEST_SETTLEMENT_NOT_VERIFIED');
 console.log(cases+' exact archived finalize trace/output fixtures + one missing-engine refusal passed; no live DB/routes');
})().catch(e=>{console.error(e);process.exitCode=1});
