import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const runtime=readFileSync("artifacts/api-server/src/lib/farm-friend-release-runtime.ts","utf8");
assert.equal([...runtime.matchAll(/batchReady:true/g)].length,1);
assert.ok(runtime.indexOf("!await verifyRuntime()")<runtime.indexOf("batchReady:true"));
assert.ok(runtime.indexOf("const saved=await journal.read")<runtime.indexOf("batchReady:true"));
const db=new PGlite();
try {
 await db.exec("create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb); create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text,settled_at timestamptz,core_settled_at timestamptz); set farm_v2.friend_asset_fence_install='reviewed-candidate';set farm_v2.friend_batch_runtime_install='reviewed-candidate'");
 for(const file of ["farm-friend-held-receipt-fence.candidate.sql","farm-friend-production-runtime.candidate.sql"])
   await db.exec(readFileSync("docs/sql/candidates/"+file,"utf8"));
 const q="select farm_v2_friend_batch_release.journal($1,$2,'ASSIST','read',null) x";
 const args=["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002"];
 await assert.rejects(db.query(q,args),/FARM_FRIEND_BATCH_DISABLED/);
 await db.exec("update farm_v2_friend_batch_release.activation set enabled=true");
 assert.equal((await db.query(q,args)).rows[0].x,null);
 console.log("FARM_FRIEND_READY_SIGNAL_PASS: disabled DB cannot be mistaken for a missing receipt after verified readiness");
}finally{await db.close();}
