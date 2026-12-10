import assert from "node:assert/strict";
import { test } from "node:test";
import { createFarmPlanterRewards } from "./farm-v2-planter-rewards.ts";

const requestId = "12345678-bbbb-4aaa-8bbb-cacabc125def";
const user = "injected-by-verified-launch";
const point = { status: "ready", displayedGrade: "玄", completedCycles: 1, remainingActiveMs: 500,
  cycleRewards: { chaosSeeds: 1, earthPotVouchers: 1 }, pendingCycles: 1, deliveredCycles: 0 };
const reward = {status:"redeemed", reward:{id:"pot-receipt", species:6, grade:"地"}};
function fixture(responses) {
  const calls = [];
  const api = createFarmPlanterRewards(async (sql, params) => {
    calls.push({sql,params});
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return { rows: [response] };
  });
  return {api,calls};
}
test("redeem refuses anonymous, malformed or mismatched receipt identity without hitting the database", async () => {
  const {api,calls} = fixture([]);
  await assert.rejects(api.redeemEarth("", {requestId}, requestId), {status:401});
  await assert.rejects(api.redeemEarth(user, {requestId}, "other"), {status:400});
  await assert.rejects(api.redeemEarth(user, {requestId, userId:"another-player"}, requestId), {status:400});
  assert.equal(calls.length,0);
});
test("disable the Earth voucher endpoint unless the Farm runtime can execute its scoped function", async () => {
  const {api,calls} = fixture([{enabled:false}]);
  await assert.rejects(api.redeemEarth(user,{requestId},requestId), {status:404});
  assert.equal(calls.length,1);
  assert.match(calls[0].sql,/has_function_privilege.*redeem_earth_pot_voucher/);
});
test("Earth redemption uses only trusted actor + stable request ID and rejects an incorrect grade", async () => {
  const {api,calls} = fixture([{enabled:true},{result:reward}]);
  assert.deepEqual(await api.redeemEarth(user,{requestId},requestId), reward);
  assert.match(calls[1].sql,/redeem_earth_pot_voucher\(\$1,\$2::uuid\)/);
  assert.deepEqual(calls[1].params,[user,requestId]);
  const bad = fixture([{enabled:true},{result:{...reward,reward:{...reward.reward,grade:"玄"}}}]);
  await assert.rejects(bad.api.redeemEarth(user,{requestId},requestId), /UNEXPECTED_RECEIPT/);
});
test("no legacy reward balance is overwritten while Earth vouchers are unavailable", async () => {
  const {api,calls} = fixture([{enabled:false}]);
  assert.equal(await api.readEarthBalance(user), undefined);
  assert.equal(calls.length,1);
});
test("Earth reads retain zero and distinguish recovery blocks without ever issuing a debit", async () => {
  const {api,calls} = fixture([{enabled:true},{result:{status:"ready",quantity:0}},
    {enabled:true},{result:{status:"recovery_required"}}]);
  assert.equal(await api.readEarthBalance(user),0);
  assert.deepEqual(await api.redeemEarth(user,{requestId},requestId),{status:"recovery_required"});
  assert.match(calls[1].sql,/read_earth_pot_voucher_balance/);
  assert.deepEqual(calls[1].params,[user]);
});
test("Chaos sync records earned cycles without bypassing the inbox or taking a request actor", async () => {
  const inactive = fixture([{enabled:false}]);
  assert.deepEqual(await inactive.api.settleChaos(user),{status:"not_active"});
  await assert.rejects(inactive.api.settleChaos(""), {status:401});
  assert.equal(inactive.calls.length,1);
  const active = fixture([{enabled:true},{result:point}]);
  assert.deepEqual(await active.api.settleChaos(user),point);
  assert.match(active.calls[1].sql,/settle_chaos_crystal\(\$1,false\)/);
  assert.deepEqual(active.calls[1].params,[user]);
});

test("offline Chaos mail sweep is dormant when SQL is absent and requests only the fixed bounded server operation",async()=>{
 const calls=[];
 const inactive=createFarmPlanterRewards(async (sql,params)=>{
   calls.push({sql,params});return {rows:[{enabled:false}]};
 });
 assert.equal(await inactive.sweepChaosInbox(),undefined);
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/sweep_chaos_crystal_inbox\(integer\)/);
 const ready=createFarmPlanterRewards(async (sql,params)=>{
   calls.push({sql,params});return {rows:[calls.length===2?{enabled:true}:{result:{status:"ready",processed:4,failed:1}}]};
 });
 assert.deepEqual(await ready.sweepChaosInbox(),{status:"ready",processed:4,failed:1});
 assert.match(calls[2].sql,/sweep_chaos_crystal_inbox\(5\)/);
 assert.deepEqual(calls[2].params,[]);
});

test("offline Chaos mail sweep rejects malformed counts",async()=>{
 const api=createFarmPlanterRewards(async sql=>({rows:[sql.includes("to_regprocedure")?{enabled:true}:{result:{status:"ready",processed:4,failed:3}}]}));
 await assert.rejects(api.sweepChaosInbox(),/FARM_CRYSTAL_INBOX_BAD_SWEEP_RECEIPT/);
});
