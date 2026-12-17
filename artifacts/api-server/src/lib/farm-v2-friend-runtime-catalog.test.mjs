import assert from "node:assert/strict";
import { test } from "node:test";
import { exactFarmFriendRuntimeCatalog, verifyScopedFarmFriendRuntime } from "./farm-v2-friend-runtime-catalog.mjs";
test("the current QA role needs only the scoped procedures, never the old owner lock",()=>{
 assert.match(exactFarmFriendRuntimeCatalog,/farm_v2_qa_friend_runtime/);
 for(const proc of ["register_child","asset_tx","read_committed_child","invoke_capability"])assert.match(exactFarmFriendRuntimeCatalog,new RegExp(proc));
 for(const proc of ["mark_committed_child","issue_bound_capability","farm_v2_friend_batch_lock_pair_candidate"])assert.match(exactFarmFriendRuntimeCatalog,new RegExp(proc));
 assert.match(exactFarmFriendRuntimeCatalog,/has_table_privilege/);
});
test("only a single true response from the independently bound connection passes",async()=>{
 let calls=0;
 const check=runtime_ready=>verifyScopedFarmFriendRuntime({async query(sql){
   calls++;assert.equal(sql,exactFarmFriendRuntimeCatalog);return {rows:[{runtime_ready}]};
 }});
 assert.equal(await check(true),true);
 assert.equal(await check(null),false);
 assert.equal(await check("true"),false);
 assert.equal(await verifyScopedFarmFriendRuntime({async query(){return {rows:[{runtime_ready:true},{runtime_ready:true}]};}}),false);
 assert.equal(await verifyScopedFarmFriendRuntime({async query(){throw Error("private internal detail");}}),false);
 assert.equal(calls,3);
});
