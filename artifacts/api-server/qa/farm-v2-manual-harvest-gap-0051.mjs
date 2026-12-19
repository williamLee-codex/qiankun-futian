import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const artifact=readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(artifact).digest('hex'),'8fa63af1b44611d412145131a77bf8979f4e70b63be1fd59fc346535689a2167');
const released=artifact.toString();
const candidate=readFileSync(new URL('../src/routes/farm-v2.ts',import.meta.url),'utf8');
const harvest=readFileSync(new URL('../src/lib/farm-v2-harvest.ts',import.meta.url),'utf8');
const idempotency=readFileSync(new URL('../src/lib/farm-v2-idempotency.ts',import.meta.url),'utf8');
const route=(s)=>s.match(/"\/farm\/v2\/lands\/:landId\/harvest",\s+authorizedRoute\([\s\S]+?mutationResponse\(req\.query\.snapshot === "1", userId, result\),?/)[0];
for(const block of [route(released),route(candidate)]){
 assert.match(block,/res\.locals\.authenticatedUserId/);assert.match(block,/req\.header\("x-request-id"\)/);
 assert.match(block,/res\.locals\.launchToken/);assert.match(block, /if \(!userId\)[\s\S]*?401/);
 assert.match(block,/if \(!requestId\)[\s\S]*?400/);assert.match(block,/if \(!launchToken\)[\s\S]*?401/);
 assert.match(block, /reconcileFarmV2PaidAccessFromCore/);assert.match(block,/Number\(req\.params\.landId\)/);
 assert.match(block,/Cache-Control", "no-store/);assert.doesNotMatch(block,/req\.body/);
}
assert.match(idempotency,/hashtextextended\(\$\{input\.userId \+ ":" \+ input\.requestId\}, 0\)/);
assert.match(idempotency,/eq\(farmV2MutationTable\.requestId, input\.requestId\),\s+eq\(farmV2MutationTable\.userId, input\.userId\)/);

const exact=released.match(/^async function harvestFarmV2Land\(input\) \{[\s\S]*?^}/m)[0];
const order=['select().from(farmV2PlayerStateTable)','select().from(farmV2LandTable)','readCurrentFarmSpiritYield(tx','executeOwnerHarvestTransaction({','isFarmHarvestBatchStamped(','redeemArmedDouble(tx','tx.update(farmV2LandTable)','tx.update(farmV2PlayerStateTable)','settledHarvestRank('].map(s=>exact.indexOf(s));
assert(order.every((n,i)=>n>=0&&(i===0||order[i-1]<n)));
assert.match(harvest,/action: `HARVEST:\$\{input\.landId\}`/);
assert.match(harvest,/\bexecuteOwnerHarvestTransaction\(\{[\s\S]+?firstFarmEnteredAt: player\.firstFarmEnteredAt\.getTime\(\),\s+now: now\.getTime\(\),\s+\}\)/);
assert.doesNotMatch(harvest,/readCurrentFarmSpiritYield|isFarmHarvestBatchStamped|redeemArmedDouble|settledHarvestRank|receiptProtocol/);

const seen=[]; const u='00000000-0000-4000-8000-000000000001';const d=new Date(1770000000000);
const tx={select:()=>({from:table=>({where:()=>({for:()=>({limit:async()=>[table==='player'?{firstFarmEnteredAt:d,warehouseState:{},effectivePaidCrystals:799}:{version:4}]})})})}),update:table=>({set:v=>({where:()=>table==='land'?{returning:async()=>[{version:5}]}:(seen.push(['player-write',v.warehouseState]),Promise.resolve())})})};
const old=runInNewContext(exact+'\nharvestFarmV2Land',{
 runFarmV2IdempotentMutation:input=>{assert.equal(input.action,'HARVEST:2');return input.execute(tx)},
 farmV2LandTable:'land',farmV2PlayerStateTable:'player',and:()=>null,eq:()=>null,sql:()=>null,
 currentFarmSpiritQualification:(uid,value)=>value,
 readCurrentFarmSpiritYield:async(reader,params)=>{assert.equal(reader,tx);assert.equal(params.userId,u);seen.push(['spirit',params.effectivePaidCrystals]);return 10},
 isFarmHarvestBatchStamped:()=>true,
 farmV2LandRowToEntity:()=>({landId:2,plantedAt:1}),
 executeOwnerHarvestTransaction:input=>{seen.push(['domain',input.fixedSpiritYieldPercent,input.additiveHarvest]);return {land:input.state.land,warehouse:{},missions:{},creditedQuantity:18,newcomerExtraQuantity:3,harvestCarry:{fixture:true}}},
 farmV2LandEntityToPersistence:()=>({}),
 redeemArmedDouble:async(reader,params)=>{assert.equal(reader,tx);assert.equal(params.actorId,u);return {warehouse:{fixtureCrops:20},bonus:2}},
 addWholeHarvestToReceipt:(_,bonus)=>({bonus}),
 settledHarvestRank:(...args)=>{seen.push(['rank',...args]);return {}},
 attachRankEarnings:(payload,proof)=>{assert.equal(proof.length,1);return payload},
});
const result=await old({userId:u,requestId:'qa',landId:2,now:d});
assert.equal(result.creditedQuantity,20);assert.equal(result.harvestCarry.bonus,2);
assert.deepEqual(seen.map(x=>x[0]),['spirit','domain','player-write','rank']);
assert.deepEqual(seen[1],['domain',10,true]);assert.deepEqual(seen[3],['rank',u,'qa',d.getTime(),'manual:2',2,20,3]);
console.log('PASS source-grounded harvest gap: auth/request scope contracts match; 0051 spirit + batch + double/carry precede capture and are missing in rebuild.');
