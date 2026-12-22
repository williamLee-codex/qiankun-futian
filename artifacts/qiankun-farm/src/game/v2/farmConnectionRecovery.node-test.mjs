import {test} from "node:test";
import assert from "node:assert/strict";
import {recoverFarmConnection} from "./farmConnectionRecovery.ts";
test("renews once then reads the authoritative scene once",async()=>{
  let n=0,reads=0;
  const got=await recoverFarmConnection(async()=>{n++},async()=>{reads++;return "old-scene"});
  assert.deepEqual([got,n,reads],["old-scene",1,1]);
});
test("unauthenticated recovery never reads or runs a mutation",async()=>{
  await assert.rejects(recoverFarmConnection(async()=>{throw Error("AUTH_REQUIRED")},async()=>assert.fail()),/AUTH_REQUIRED/);
});
test("one deadline cancels the entire renewal and read chain",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let signal;
  const operation=recoverFarmConnection(async()=>{},s=>{signal=s;return new Promise(()=>{})});
  await Promise.resolve();
  t.mock.timers.tick(5000);
  await assert.rejects(operation,{name:"TimeoutError"});
  assert.equal(signal.aborted,true);
});
