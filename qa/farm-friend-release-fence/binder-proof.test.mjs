import assert from "node:assert/strict";
import test from "node:test";
import { bindProductionFriendBatchChild as bind } from "../../artifacts/api-server/src/lib/farm-friend-production-binder.mjs";
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
const request = {actorId:id(1),launchToken:"fvs1."+"a".repeat(43),requestId:id(2),kind:"BORROW"};
const action = {actorId:id(1),targetId:id(3),requestId:id(4),
  expectedFarmDayStart:Math.floor((Date.now()+10800000)/86400000)*86400000-10800000};
function fixture() {
  let row = null;
  const calls = [];
  const ports = {
    verifyRuntime: async () => true,
    verifyCoreLaunch: async () => ({actorId:id(1),appId:"qiankun-futian"}),
    deriveChildId: () => id(4),
    readPair: async () => row,
    registerHeldChild: async (scope) => {
      calls.push("register");
      if (row) return {...row, created:false};
      row = {...scope, operationId:id(5), targetOperationId:id(6), state:"OPEN"};
      return {...row, created:true};
    },
    beginRosterHeldChild: async pair => { calls.push("begin"); return pair; },
    verifyAndPersistHeldGrant: async pair => { calls.push("witness"); return {...pair,persisted:true,expiresAt:Date.now()+3000}; },
    runAssetTransaction: async () => {
      calls.push("asset");
      row = {...row,state:"COMMITTED",durableFinalized:true,coreSettled:false,
             receipt:{oneClick:true,successful:true,landIds:[2]}};
    },
    settleHeldChild: async pair => { calls.push("end"); return {...pair,settled:true}; },
    recordCommittedEnd: async () => { calls.push("record"); row.coreSettled = true; return true; },
  };
  return { ports, calls };
}
test("refuses inactive or wrong Core actor before touching the journal", async () => {
 const f = fixture();
 await assert.rejects(bind(request,{...f.ports, verifyRuntime:async () => false}), /DISABLED/);
 await assert.rejects(bind(request,{...f.ports, verifyCoreLaunch:async () => ({actorId:id(8),appId:"qiankun-futian"})}), /DISABLED/);
 assert.deepEqual(f.calls,[]);
});
test("fences exact child, then commits, settles and replays without a second mutation", async () => {
 const f=fixture(), app=await bind(request,f.ports);
 await assert.rejects(app.mutateHeldChild({...action,requestId:id(8)},()=>{}), /DISABLED/);
 assert.deepEqual(await app.mutateHeldChild(action,()=>{}),{successful:true,landIds:[2]});
 assert.deepEqual(await app.readChildReceipt(action),{successful:true,landIds:[2]});
 assert.deepEqual(f.calls,["register","begin","witness","asset","end","record"]);
});
test("expired/mismatched witness never mutates or releases Core; retry remains pending", async () => {
 for(const fail of [{expiresAt:Date.now()-1},{targetId:id(9)}]){
  const f=fixture(), witness=f.ports.verifyAndPersistHeldGrant;
  f.ports.verifyAndPersistHeldGrant=async (...a)=>({...await witness(...a),...fail});
  const app=await bind(request,f.ports);
  await assert.rejects(app.mutateHeldChild(action,()=>{}), /RECOVERY_REQUIRED/);
  await assert.rejects(app.mutateHeldChild(action,()=>{}), /RECOVERY_REQUIRED/);
  assert.deepEqual(f.calls,["register","begin","witness"]);
 }
});
test("lost End ack leaves only End to retry; no second grant or asset call", async () => {
 const f=fixture(), end=f.ports.settleHeldChild;
 f.ports.settleHeldChild=async pair => { await end(pair); throw new Error("transport"); };
 const app=await bind(request,f.ports);
 await assert.rejects(app.mutateHeldChild(action,()=>{}),/transport/);
 f.ports.settleHeldChild=end;
 assert.deepEqual(await app.mutateHeldChild(action,()=>{}),{successful:true,landIds:[2]});
 assert.deepEqual(f.calls,["register","begin","witness","asset","end","end","record"]);
});
test("competing retries do not open a second held child", async () => {
 const f=fixture(), app=await bind(request,f.ports);
 const results = await Promise.allSettled([app.mutateHeldChild(action,()=>{}),app.mutateHeldChild(action,()=>{})]);
 assert.ok(results.some(item=>item.status==="fulfilled"));
 for (const key of ["begin","asset","record"]) assert.equal(f.calls.filter(c=>c===key).length,1);
});
