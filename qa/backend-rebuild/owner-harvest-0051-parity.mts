import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { executeOwnerHarvest0051 } from "../../artifacts/qiankun-farm/src/game/v2/ownerHarvest0051";
import { addWholeHarvestToReceipt, creditFarmHarvestCarry, forgetFarmHarvestBatch, stampFarmHarvestBatch } from "../../artifacts/qiankun-farm/src/game/v2/farmHarvestCarry";
import { applyHarvestYield, formationBonuses, NEUTRAL_FORMATION_BONUSES } from "../../artifacts/qiankun-farm/src/game/v2/formationEffects";
import { harvestMatureLand, settleLandMaturity } from "../../artifacts/qiankun-farm/src/game/v2/landRuntime";
import { createMissionState, recordMissionEvent } from "../../artifacts/qiankun-farm/src/game/v2/missionRuntime";
import { applyNewbieHarvestMultiplier, isNewbieHarvestWindow } from "../../artifacts/qiankun-farm/src/game/v2/timeRuntime";
import { createEmptyFarmWarehouse, depositHarvest } from "../../artifacts/qiankun-farm/src/game/v2/warehouseRuntime";
const bytes=readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(bytes).digest("hex"),"8fa63af1b44611d412145131a77bf8979f4e70b63be1fd59fc346535689a2167");
const oldCode=bytes.toString("utf8");
function extract(n:string){const m=oldCode.match(new RegExp("^function "+n+"\\([^]*?^}","m"));assert(m,n);return m[0]}
const old=runInNewContext(["applyFixedSpiritYield","settleHarvestToWarehouse","executeOwnerHarvestTransaction"].map(extract).join("\n")+"\nexecuteOwnerHarvestTransaction",{
 applyHarvestYield,formationBonuses,NEUTRAL_FORMATION_BONUSES,harvestMatureLand,settleLandMaturity,recordMissionEvent,
 applyNewbieHarvestMultiplier,isNewbieHarvestWindow,depositHarvest,creditFarmHarvestCarry,forgetFarmHarvestBatch,
}) as typeof executeOwnerHarvest0051;
const now=Date.UTC(2026,11,12);
const warehouse=createEmptyFarmWarehouse(), missions=createMissionState(now);
let count=0;
for(const landId of [1,2,3,4,5,6] as const)
for(const plantedQuantity of [1,3,18]) for(const mode of ["unstamped","matching","stale"] as const)
for(const spirit of [undefined,0,10,15,20]) for(const first of [now-3600000,now-8*86400000])
for(const additiveHarvest of [false,true]) {
 const land={landId,plantedQuantity,plantedAt:now-7200000,maturesAt:now-1,accessActive:true,lifecycle:"GROWING" as const};
 const stock=mode==="unstamped"?warehouse:stampFarmHarvestBatch(warehouse,{...land,plantedAt:land.plantedAt-(mode==="stale"?1:0)},3,16);
 const arg={state:{land,warehouse:stock,missions},firstFarmEnteredAt:first,now,additiveHarvest,fixedSpiritYieldPercent:spirit};
 const before=JSON.stringify(arg);
 const got=executeOwnerHarvest0051(arg);
 assert.equal(JSON.stringify(got),JSON.stringify(old(arg)));
 assert.equal(JSON.stringify(arg),before);
 assert.equal(got.warehouse.crops[landId],got.creditedQuantity);
 if(additiveHarvest&&mode==="matching"){
   assert(got.harvestCarry);assert.equal(got.warehouse.harvestSettlementV1?.batchByLand[landId],undefined);
   const compensated=addWholeHarvestToReceipt(got.harvestCarry,2);
   assert.equal(compensated.creditedQuantity,got.creditedQuantity+2);
   assert.equal(compensated.carryOut,got.harvestCarry.carryOut);
 }else assert.equal(got.harvestCarry,undefined);
 assert.throws(()=>executeOwnerHarvest0051({...arg,state:got}),/LAND_NOT_HARVESTABLE/);
 count++;
}
let stock=warehouse;
for(const [i,expected,out] of [[0,18,48],[1,18,96],[2,19,44]]){
 const land={landId:1 as const,plantedQuantity:3,plantedAt:now+i-1,maturesAt:now+i,accessActive:true,lifecycle:"MATURE" as const};
 stock=stampFarmHarvestBatch(stock,land,0,16);
 const r=executeOwnerHarvest0051({state:{land,warehouse:stock,missions},firstFarmEnteredAt:now-1000,now:now+i,additiveHarvest:true});
 assert.equal(r.creditedQuantity,expected);assert.equal(r.harvestCarry?.carryOut,out);assert.equal(r.newcomerExtraQuantity,15);
 stock=r.warehouse;
}
assert.equal(stock.crops[1],55);
console.log("PASS 0051 pure owner harvest parity:",count,"cases; exact carry 18/18/19 with 48/96/44 hundredths; replayed empty field rejected.");
