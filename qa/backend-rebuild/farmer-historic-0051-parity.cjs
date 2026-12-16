const assert = require("node:assert/strict"), fs = require("node:fs"), p = require("node:path");
const ts = require(process.env.TS ?? "typescript");
const root = p.resolve(__dirname, "../..");
const lib = p.join(root, "artifacts/api-server/src/lib");
const game = p.join(root, "artifacts/qiankun-farm/src/game/v2");
const cache = new Map();
const sql = (text,...args) => ({text:text.join("?"),args});
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module={exports:{}};cache.set(file,module);
  const body=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("module","exports","require",body)(module,module.exports,n=>n==="drizzle-orm"?{sql}:n.startsWith(".")?load(p.resolve(p.dirname(file),n+".ts")):require(n));
  return module.exports;
}
const engine=load(p.join(game,"historicFarmerLandTransaction0051.ts")).executeHistoricFarmerLandTransaction0051;
const history=load(p.join(lib,"farm-v2-harvest-history-0051.ts"));
const legacy=load(p.join(game,"farmerLandTransaction.ts")).executeFarmerLandTransaction;
const context={
  ...load(p.join(game,"canonicalLandData.ts")), ...load(p.join(game,"formationEffects.ts")),
  ...load(p.join(game,"farmHarvestCarry.ts")), ...load(p.join(game,"warehouseRuntime.ts")),
  ...load(p.join(game,"farmAdditiveFieldBonuses.ts")), ...load(p.join(game,"timeRuntime.ts")),
  ...load(p.join(game,"potRuntime.ts")), ...load(p.join(game,"workshopRuntime.ts")), sql,
};
const archive = fs.readFileSync(process.env.ARCHIVE,"utf8");
function between(from,to){const i=archive.indexOf(from); const j=archive.indexOf(to,i+from.length);assert.ok(i>=0&&j>i);return archive.slice(i,j);}
const old = new Function(...Object.keys(context),
  between("function settleFarmerLand(input)","// src/lib/farm-v2-gameplay.ts")+
  between("function applyFixedSpiritYield(","function applyHarvestYield(")+
  between("var obj = (x)","// src/lib/farm-v2-gameplay.ts")+
  "return { engine:executeFarmerLandTransaction, decode, read:readFarmHarvestHistory };")(...Object.values(context));
const now=1797000000000, plantedAt=now-48*3600000, earlier=plantedAt-1000;
const base={activeFormation:null,formations:[],pots:[]};
const historyValue={sourceVersion:2,epochMs:earlier,activeFromMs:plantedAt,baseline:base,events:[
  {atMs:plantedAt+2000,snapshot:{...base,pots:[{id:"historic-growth",species:1,grade:context.POT_GRADES[5],displayed:true}]}},
]};
const snapshot=history.decodeFarmHarvestHistory0051(historyValue,plantedAt,now), oldSnapshot=old.decode(historyValue,plantedAt,now);
const assertSameResult=(first,second)=>assert.deepEqual(first,second);
(async()=>{
  let cases=0;
  for(const landId of [1,5,6])for(const at of [plantedAt-1,plantedAt,plantedAt+1999,plantedAt+2000,now,now+1]){
    assertSameResult(snapshot.sourceAt(landId,at),oldSnapshot.sourceAt(landId,at));
    assertSameResult(snapshot.growthAt(landId,at),oldSnapshot.growthAt(landId,at));cases++;
  }
  for(const landId of [1,5,6])for(const starting of ["EMPTY","GROWING","MATURE"])for(const stamp of [false,true])for(const enrollment of [false,true])for(const seeds of [0,100])for(const newbie of [false,true]) {
    const land={landId,accessActive:true,lifecycle:starting,plantedAt:starting==="EMPTY"?null:plantedAt,
      maturesAt:starting==="EMPTY"?null:plantedAt+context.growthDurationMs(landId),plantedQuantity:starting==="EMPTY"?0:3};
    let warehouse={...context.createEmptyFarmWarehouse(),seeds:{...context.createEmptyFarmWarehouse().seeds,[landId]:seeds}};
    if(stamp&&land.plantedAt!==null)warehouse=context.stampFarmHarvestBatch(warehouse,land,1);
    const args={farmer:{entitled:true,enabledByLand:{[landId]:true}},land,warehouse,now,
      firstFarmEnteredAt:now-(newbie?5:30)*86400000,harvestCutoverMs:earlier,stampNewHarvestBatches:enrollment,
      fixedSpiritYieldAt:(id,at)=>id<=5&&at<now?10:0,waiveSeedDebit:(_id,at)=>at===now};
    const run=(calculate,history)=>{const activity=[], rank=[];return {result:calculate({...args,harvestSourceAt:history.sourceAt,growthAt:history.growthAt,onActivity:e=>activity.push(e),onRankHarvest:x=>rank.push(x)}),activity,rank};};
    assertSameResult(run(engine,snapshot),run(old.engine,oldSnapshot));cases++;
    if(!stamp) {
      const plain={farmer:args.farmer,land,warehouse,now,firstFarmEnteredAt:args.firstFarmEnteredAt};
      assertSameResult(engine(plain),legacy(plain));cases++;
    }
  }
  const raw = await history.readFarmHarvestHistory0051({execute:async q=>({rows:q.text.includes("pg_catalog")?[{available:true}]:[{timeline:historyValue}]})},"user",plantedAt,now);
  assert.ok(raw);assert.equal(raw.epoch,snapshot.epoch);cases++;
  assert.equal(await history.readFarmHarvestHistory0051({execute:async()=>({rows:[{available:false}]})},"user",plantedAt,now),undefined);cases++;
  assert.throws(()=>history.decodeFarmHarvestHistory0051({...historyValue,activeFromMs:now},plantedAt,now),{message:"FARM_FARMER_INVALID_HARVEST_HISTORY"});cases++;
  console.log(cases+" exact archived 0051 farmer engine, growth history and legacy fixtures passed");
})().catch(e=>{console.error(e);process.exitCode=1});
