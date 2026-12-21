import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { formationBonuses } from "../../artifacts/qiankun-farm/src/game/v2/formationEffects";
import { potAbilityForGrade } from "../../artifacts/qiankun-farm/src/game/v2/potAbilityMatrix";
import { POT_GRADES } from "../../artifacts/qiankun-farm/src/game/v2/potRuntime";
import { isNewbieHarvestWindow } from "../../artifacts/qiankun-farm/src/game/v2/timeRuntime";
import { createEmptyFarmWarehouse, depositHarvest } from "../../artifacts/qiankun-farm/src/game/v2/warehouseRuntime";
import { workshopState } from "../../artifacts/qiankun-farm/src/game/v2/workshopRuntime";
import { creditFarmHarvestCarry, stampFarmHarvestBatch } from "../../artifacts/qiankun-farm/src/game/v2/farmHarvestCarry";
import type { FarmLandId } from "../../artifacts/qiankun-farm/src/game/v2/canonicalLandData";

const bytes=readFileSync(process.argv[2]);
const expected=process.argv[3];
assert(expected&&/^[a-f0-9]{64}$/.test(expected));
assert.equal(createHash("sha256").update(bytes).digest("hex"),expected);
const oldCode=bytes.toString("utf8");
function slice(from:string,to:string){
 const a=oldCode.indexOf(from),b=oldCode.indexOf(to,a+1);
 assert(a>=0&&b>a&&b-a<15000,"0051 module boundary mismatch");
 return oldCode.slice(a,b);
}
const old=runInNewContext(
 slice("// ../qiankun-farm/src/game/v2/farmAdditiveFieldBonuses.ts","// ../qiankun-farm/src/game/v2/warehouseRuntime.ts")+
 slice("// ../qiankun-farm/src/game/v2/farmHarvestCarry.ts","// src/lib/farm-v2-harvest-carry-overview.ts")+
 "({creditFarmHarvestCarry,stampFarmHarvestBatch})",
 {formationBonuses,potAbilityForGrade,POT_GRADES,isNewbieHarvestWindow,workshopState,depositHarvest},{timeout:1000},
) as {creditFarmHarvestCarry:typeof creditFarmHarvestCarry;stampFarmHarvestBatch:typeof stampFarmHarvestBatch};
const now=Date.UTC(2026,11,12);
let checks=0;
for(const id of [1,2,3,4,5,6] as const)for(const rate of [0,1,3,6,10,15,25])
for(const friendship of [undefined,0,16])for(const carry of [0,37,99])for(const quantity of [0,1,3,20])
for(const newbie of [false,true]){
 const plot={landId:id as FarmLandId,plantedAt:now};
 const initial=createEmptyFarmWarehouse();
 const stamped=stampFarmHarvestBatch(initial,plot,rate,friendship);
 assert.equal(JSON.stringify(stamped),JSON.stringify(old.stampFarmHarvestBatch(initial,plot,rate,friendship)));
 const warehouse={...stamped,harvestSettlementV1:{...stamped.harvestSettlementV1,carryByLand:{[id]:carry}}};
 const input={warehouse,land:plot,rawQuantity:quantity,firstFarmEnteredAt:newbie?now-1000:null,
  harvestedAt:now+3600000,formationPercentAtHarvest:15,spiritHarvestPercent:10};
 assert.equal(JSON.stringify(creditFarmHarvestCarry(input)),JSON.stringify(old.creditFarmHarvestCarry(input)));
 checks++;
}
console.log("0051 harvest carry differential cases:",checks);
