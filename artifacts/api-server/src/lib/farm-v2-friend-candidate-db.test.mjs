import assert from "node:assert/strict";
import {test} from "node:test";
import {createCandidateFriendDatabase, isCandidateFriendDatabase, tryRunCandidateFriendDatabase} from "./farm-v2-friend-candidate-db.ts";

const pool=(max=4, db="farm_v2_acceptance_20261217", user="farm_v2_qa_friend_runtime")=>({
 options:{max,database:db,user},
 query(){throw Error("unwanted I/O");}, connect(){throw Error("unwanted I/O");},
});
const database=($client)=>({$client, transaction(){throw Error("unwanted I/O");}});
const ordinary=pool(), authority=pool();
test("one dedicated physical pool is bound to the Drizzle engine",()=>{
 const scoped=pool();
 const adapter=createCandidateFriendDatabase(scoped,database(scoped),{ordinary,authority});
 assert.equal(adapter.pool,scoped);
 assert.equal(adapter.db.$client,scoped);
 assert.equal(isCandidateFriendDatabase(adapter),true);
 assert.equal(isCandidateFriendDatabase({...adapter}),false);
 assert.equal(Object.isFrozen(adapter),true);
});
test("refuses default, split, insufficient, owner and wrong database pools before I/O",()=>{
 const scoped=pool(4);
 for(const [p,d] of [
   [ordinary,database(ordinary)],[authority,database(authority)],[scoped,database(pool())],
   [pool(3),null],[pool(9),null],[pool(4,"neondb"),null],
   [pool(4,"farm_v2_acceptance_20261217","neondb_owner"),null],
 ]) assert.throws(()=>createCandidateFriendDatabase(p,d??database(p),{ordinary,authority}),/ISOLATED_DATABASE_REQUIRED/);
});

test("same-pool admission reserves capacity for authority and child transactions",async()=>{
 const scoped=pool(), db=database(scoped);
 const a=createCandidateFriendDatabase(scoped,db,{ordinary,authority});
 const b=createCandidateFriendDatabase(scoped,db,{ordinary,authority});
 let release;
 const running=tryRunCandidateFriendDatabase(a,()=>new Promise(ok=>{release=ok;}));
 assert.equal(await tryRunCandidateFriendDatabase(b,()=>{throw Error("oversubscribed");}),null);
 release("done");
 assert.equal(await running,"done");
 await assert.rejects(tryRunCandidateFriendDatabase(a,async()=>{throw Error("failed action");}),/failed action/);
 assert.equal(await tryRunCandidateFriendDatabase(b,async()=>"resumed"),"resumed");
});
