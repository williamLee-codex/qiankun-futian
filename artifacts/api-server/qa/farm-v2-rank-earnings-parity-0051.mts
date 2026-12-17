import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { getExchangeRate } from "../../qiankun-farm/src/game/v2/canonicalEconomyData";
import * as rank from "../src/lib/farm-v2-rank-earnings";
import * as receipt from "../src/lib/farm-v2-rank-receipt";

const original = readFileSync(process.argv[2], "utf8");
const names = ["validIdentity", "earning", "harvestRankEvent", "incomeRankEvent", ...Object.keys(receipt)];
const originals = names.map(n => original.match(new RegExp("^(?:async )?function "+n+"\\([^]*?^}", "m"))?.[0]);
assert(originals.every(Boolean));
const initializers = original.split("\n").filter(l => /^    (harvestPointsPerCrop|memberUuid|safeComponent|evidence|privateKey|cultivationEvidence|cultivationKey|collectionEvidence|collectionKey) = /.test(l)).filter(l => !l.includes("event"));
const old = runInNewContext(originals.join("\n") + "\n" + initializers.join("\n") + "\n({" + names.join(",") + "})", {createHash, getExchangeRate, process});
const prior = process.env.FARM_V2_RANK_EARNINGS_CAPTURE;
let count=0;
try {
const id={memberId:"00000000-0000-4000-8000-000000000001", requestId:"farm-test-order", occurredAt:1770000000000, completed:true};
for (const flag of [undefined,"0","1","true"]) {
 if(flag===undefined) delete process.env.FARM_V2_RANK_EARNINGS_CAPTURE; else process.env.FARM_V2_RANK_EARNINGS_CAPTURE=flag;
 for(const land of [0,1,2,3,4,5,6,7]) for(const qty of [-2,0,1,2,18,Number.MAX_SAFE_INTEGER]) for(const extra of [undefined,-1,0,1,3,18,Infinity]) {
  const proof={landId:land,creditedQuantity:qty,newcomerExtraQuantity:extra};
  assert.equal(JSON.stringify(rank.harvestRankEvent(id,proof,"land-a")),JSON.stringify(old.harvestRankEvent(id,proof,"land-a")));
  const args=[id.memberId,id.requestId,id.occurredAt,"land-a",land,qty,extra] as const;
  assert.equal(JSON.stringify(receipt.settledHarvestRank(...args)),JSON.stringify(old.settledHarvestRank(...args)));
  count+=2;
 }
 for(const land of [0,1,2,3,4,5,6,7]) for(const crops of [0,1,2,3,5,7,22]) {
  const proof={reason:"farm_crop_reward",direction:"credit",currency:"coin",action:"crop-exchange:"+land+":20",landId:land,cropsConsumed:crops,rewardQuantity:5};
  assert.equal(JSON.stringify(rank.incomeRankEvent(id,proof)),JSON.stringify(old.incomeRankEvent(id,proof))); count++;
 }
 let locks=0; const fence=async()=>{locks++};
 for(const r of [receipt,old]) {
  const body={creditedQuantity:18};
  r.attachRankEarnings(body,[r.settledHarvestRank(id.memberId,id.requestId,id.occurredAt,"land-a",2,18,3)]);
  r.tagFarmCultivationReceipt(body,{proof:"cultivation"}); r.attachCollectionReceipt(body,{proof:"collection"});
  assert.equal(JSON.stringify(body),'{"creditedQuantity":18}');
  await assert.rejects(r.writeFarmReceipt(body,async()=>{throw Error("fence failed")}),/fence failed/);
  const saved=await r.writeFarmReceipt(body,fence);
  assert.equal(saved._farmRankEarningsV1?.[0].points,flag==="1"?495:undefined);
  assert.equal(saved._farmCultivationRankV1.proof,"cultivation"); assert.equal(saved._farmCollectionRankV1.proof,"collection");
  assert.equal(JSON.stringify(r.readPublicFarmReceipt(saved)),JSON.stringify(body));
 }
 assert.equal(locks,2);
}
}finally{if(prior===undefined)delete process.env.FARM_V2_RANK_EARNINGS_CAPTURE;else process.env.FARM_V2_RANK_EARNINGS_CAPTURE=prior;}
console.log(count+" compiled-release parity checks plus private receipt/fence/replay cases passed.");
