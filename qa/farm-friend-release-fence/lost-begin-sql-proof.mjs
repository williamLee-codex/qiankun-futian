import assert from "node:assert/strict";
import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const read=file=>fs.readFileSync(new URL("../../docs/sql/candidates/"+file,import.meta.url),"utf8");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const day=Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const child="farm-assist-all:"+day+":"+id(103);
const args=[id(1),id(2),id(104),child,"ASSIST",day,id(101),id(102)];
const result=async(q,p)=>(await db.query(q,p)).rows[0]?.x;
try {
 const source=fs.readFileSync(new URL("candidate-proof.mjs",import.meta.url),"utf8");
 const setup=/await db\.exec\(\x60([\s\S]+?)\x60\);/.exec(source)[1]
   .replace("id uuid primary key,state text);","id uuid primary key,state text,user_id uuid);")
   .replace("values ($2,''OPEN'')","values ($2,''OPEN'',$1)");
 await db.exec(setup);
 await db.exec(execFileSync("git", ["show","HEAD:artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql"],{encoding:"utf8"}));
 await db.exec("create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb); create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text,settled_at timestamptz,core_settled_at timestamptz); set farm_v2.friend_asset_fence_install='reviewed-candidate';set farm_v2.friend_batch_runtime_install='reviewed-candidate';set farm_v2.friend_core_fence_release_install='reviewed-candidate';set farm_v2.friend_batch_end_install='reviewed-candidate'");
 for(const f of ["core-farm-friend-release-fence.candidate.sql","farm-friend-held-receipt-fence.candidate.sql","core-farm-friend-release-end.candidate.sql","farm-friend-production-runtime.candidate.sql"])await db.exec(read(f));
 for(let i=1;i<=31;i++){
   await db.query("insert into auth.users(id) values($1)",[id(i)]);
   await db.query("insert into core.users values($1,'active')",[id(i)]);
   if(i>1)await db.query("insert into public.platform_friendships values($1,$2,'active')",[id(1),id(i)]);
 }
 await db.exec("update farm_core_friend_fence_release.activation set enabled=true");
 const expiry=Date.now()+14000;
 const begin="select public.farm_v2_begin_friend_batch_release_child($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) x";
 const recovery="select public.farm_v2_read_exact_friend_batch_begin_recovery($1) x";
 const values=[args[0],args[1],args[6],args[7],args[3],args[4],args[2],args[5],"YQ","a".repeat(86),expiry];
 assert.equal(await result(recovery,[args[6]]),null);
 await db.exec("begin");
 assert.equal((await result(begin,values)).operationId,args[6]);
 await db.exec("rollback");
 assert.equal(await result(recovery,[args[6]]),null,"BEGIN and escrow must roll back together");
 assert.equal((await result(begin,values)).operationId,args[6]);
 const escrow=await result(recovery,[args[6]]);
 assert.equal(escrow.expiresAt,expiry);assert.equal(escrow.targetOperationId,args[7]);assert.equal(escrow.parentId,args[2]);
 await db.exec("set role service_role");
 await assert.rejects(result(recovery,[args[6]]),/permission denied/);
 await db.exec("reset role");
 await db.query("insert into farm_v2_friend_batch_release.plans values($1,$2,'ASSIST','{}',null,null)",[args[0],args[2]]);
 await db.query("insert into farm_v2_friend_batch_release.pairs values($1,$3,$2,$6,$4,$5,$7,$8)",args);
 await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$5,'FRIEND:ASSIST','OPEN',null,null),($3,$4,$5,'FRIEND:ASSIST','OPEN',null,null)",[args[6],args[0],args[7],args[1],child]);
 const fence="select farm_v2_friend_batch_release.fence_lost_begin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) x";
 const digest="a".repeat(64);
 assert.equal(await result(fence,[...args,digest,expiry]),true);
 assert.equal(await result(fence,[...args,"b".repeat(64),expiry]),false,"conflicting evidence cannot replace exact fence");
 assert.equal((await db.query("select count(*)::int n from public.farm_v2_authorization_attempt where state='FENCED'")).rows[0].n,2);
 console.log("BEGIN_ESCROW_SQL_PASS: atomic rollback/commit with original permits, scoped recovery, exact first fence cannot be replaced");
} finally {await db.close();}
