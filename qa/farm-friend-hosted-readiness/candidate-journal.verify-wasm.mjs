import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE??"").href);
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
// Ephemeral WASM memory only. No interface can connect to hosted PostgreSQL.
const pg=new PGlite();
const raw=await readFile(new URL("../farm-friend-acceptance-db/schema-owner-only.sql",import.meta.url),"utf8");
const ddl=raw.split("EXECUTE $ddl$")[1].split("$ddl$;")[0];
await pg.exec(ddl);
await pg.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable as 'select true'");
const journal=await readFile(new URL("./candidate-journal.review.sql",import.meta.url),"utf8");
await pg.exec(journal.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
// Swap only the platform catalog attestation within this WASM fixture.
await pg.exec("create or replace function farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() returns boolean language sql stable as 'select current_user = ''postgres'''");
const a="55111111-aaaa-4aaa-8111-111111111111",marker="55777777-aaaa-4aaa-8777-222222222222",r="55444444-aaaa-4aaa-8444-222222222222";
const fa="dpl_0123456789abcdefghijklmnopq",co="dpl_abcdefghijklmnopqrstuvwxyzZ",fh="farm-new-journal-qa.vercel.app",ch="core-new-journal-qa.vercel.app";
const fs="a".repeat(40),cs="b".repeat(40);
const args=[marker,fa,co,fs,cs,fh,ch,a,r,"ASSIST"];
await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
 marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",fh,ch,fa,co,fs,cs,Date.now()+60000]);
const targets=Array.from({length:30},(_,i)=>{
 const targetId="22222222-aaaa-4aaa-8111-"+String(i+1).padStart(12,"0");
 const d=createHash("sha256").update(JSON.stringify(["farm.v2.assist.all.v1",a,r,targetId])).digest("hex");
 return {targetId,requestId:[d.slice(0,8),d.slice(8,12),"4"+d.slice(13,16),"8"+d.slice(17,20),d.slice(20,32)].join("-")};
});
await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 select $1,$2,t,true from unnest($3::uuid[]) t",[marker,a,targets.map(t=>t.targetId)]);
const day=Number((await pg.query("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) d")).rows[0].d);
const call=async(action,p=null,override=args)=>(await pg.query("select farm_v2_friend_candidate_journal_v1.apply($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) as x",[action,...override,p===null?null:JSON.stringify(p)])).rows[0].x;
const plan={actorId:a,requestId:r,kind:"ASSIST",dayStart:day,targets};
assert.deepEqual((await call("put",plan)).plan,plan);
assert.deepEqual((await call("put",{...plan,unexpected:1})).plan,plan);
await assert.rejects(call("read",null,[...args.slice(0,-1),"BORROW"]),/REQUEST_ID_ACTION_MISMATCH/);
const other=[...args];other[7]="11111111-aaaa-4aaa-8111-111111111111";
await assert.rejects(call("read",null,other),/FARM_FRIEND_CANDIDATE_JOURNAL_SCOPE/);
assert.equal(await call("check-lock"),false);
await assert.rejects(call("checkpoint",{successful:1,skipped:0}),/FARM_FRIEND_CANDIDATE_JOURNAL_LOCK_REQUIRED/);
await pg.exec("BEGIN");
assert.equal(await call("lock"),true);
assert.equal(await call("check-lock"),true);
await call("checkpoint",{successful:1,skipped:0});
await pg.exec("ROLLBACK");
assert.deepEqual((await call("read")).progress,{successful:0,skipped:0});
await pg.exec("BEGIN");
assert.equal(await call("lock"),true);
await call("checkpoint",{successful:1,skipped:0});
const receipt={status:"complete",successful:1,skipped:29,pending:0};
assert.deepEqual((await call("seal",receipt)).receipt,receipt);
await pg.exec("COMMIT");
assert.equal(await call("check-lock"),false);
assert.deepEqual((await call("read")).receipt,receipt);
console.log("FARM_FRIEND_CANDIDATE_JOURNAL_PGLITE_PASS plan=1 wrong_kind_denied=1 wrong_actor_denied=1 lock=1 rollback=1 seal=1");

const runtime="farm_v2_qa_journal_fixture", otherRole="farm_v2_qa_other_fixture", deniedRole="farm_v2_qa_default_fixture";
for(const role of [runtime,otherRole,deniedRole])
 await pg.exec("create role "+role+" login noinherit nosuperuser nocreaterole nocreatedb noreplication nobypassrls");
// Fixture ACL only; neither the review migration nor any hosting config grants a role.
for(const role of [runtime,otherRole]){
 await pg.exec("grant usage on schema farm_v2_friend_candidate_journal_v1 to "+role);
 await pg.exec("grant execute on function farm_v2_friend_candidate_journal_v1.invoke_capability(text,text,jsonb) to "+role);
}
const good="K".repeat(43), expired="L".repeat(43), revoked="M".repeat(43),
 fresh="N".repeat(43),notYet="P".repeat(43),unknown="O".repeat(43);
const r2="55444444-aaaa-4aaa-8444-222222222223", tNow=Date.now();
for(const [token,request,issued,ends,dead] of [
 [good,r,tNow-2000,tNow+30000,false],[fresh,r2,tNow-2000,tNow+30000,false],
 [expired,r,tNow-2000,tNow-1000,false],[revoked,r,tNow-2000,tNow+30000,true],[notYet,r,tNow+10000,tNow+30000,false],
]) await pg.query("insert into farm_v2_friend_candidate_journal_v1.capabilities select sha256(convert_to($1,'UTF8')),sc.marker,$3::uuid,$4::uuid,'ASSIST',$5::regrole::oid,farm_v2_friend_candidate_journal_v1.scope_fingerprint(sc),$6,$7,$8 from public.farm_v2_friend_batch_candidate_scope_v1 sc where sc.marker=$2",
 [token,marker,a,request,runtime,issued,ends,dead]);
const callCap=async(token,verb,payload=null)=>(await pg.query(
 "select farm_v2_friend_candidate_journal_v1.invoke_capability($1,$2,$3::jsonb) result",
 [token,verb,payload===null?null:JSON.stringify(payload)])).rows[0].result;
await assert.rejects(callCap(good,"read"),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await pg.exec("SET ROLE "+runtime);
await assert.rejects(callCap(good,"read"),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await pg.exec("RESET ROLE");
await pg.exec("SET SESSION AUTHORIZATION "+deniedRole);
await assert.rejects(callCap(good,"read"),/permission denied/);
await pg.exec("RESET SESSION AUTHORIZATION");
await pg.exec("SET SESSION AUTHORIZATION "+otherRole);
await assert.rejects(callCap(good,"read"),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await pg.exec("RESET SESSION AUTHORIZATION");
await pg.exec("SET SESSION AUTHORIZATION "+runtime);
assert.equal((await pg.query("select session_user")).rows[0].session_user,runtime);
assert.deepEqual((await callCap(good,"read")).receipt,receipt);
for(const token of [expired,revoked,notYet,unknown])await assert.rejects(callCap(token,"read"),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await assert.rejects(callCap(good,"read",{actorId:"fake"}),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await assert.rejects(callCap(good,"put",{...plan,requestId:r2}),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await assert.rejects(callCap(good,"put",{...plan,kind:"BORROW"}),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await assert.rejects(callCap(good,"put",{...plan,actorId:"11111111-aaaa-4aaa-8111-111111111111"}),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
for(const name of ["farm_v2_friend_candidate_journal_v1.batches","farm_v2_friend_candidate_journal_v1.capabilities",
 "public.farm_v2_friend_batch_candidate_scope_v1","public.farm_v2_friend_batch_candidate_hold_v1"])
 await assert.rejects(pg.query("select * from "+name),/permission denied/);
await assert.rejects(call("read"),/permission denied/);
await assert.rejects(pg.query("select public.farm_v2_friend_batch_bind_verified_hold_candidate_v1('{}'::jsonb,'a','b','c')"),/permission denied/);
assert.equal(await callCap(fresh,"read"),null);
const plan2={...plan,requestId:r2,targets:targets.map(({targetId})=>{
 const q=createHash("sha256").update(JSON.stringify(["farm.v2.assist.all.v1",a,r2,targetId])).digest("hex");
 return {targetId,requestId:[q.slice(0,8),q.slice(8,12),"4"+q.slice(13,16),"8"+q.slice(17,20),q.slice(20,32)].join("-")};
})};
assert.deepEqual((await callCap(fresh,"put",plan2)).plan,plan2);
await pg.exec("BEGIN");
assert.equal(await callCap(fresh,"lock"),true);
assert.equal(await callCap(fresh,"check-lock"),true);
assert.equal(await callCap(good,"check-lock"),false);
await callCap(fresh,"checkpoint",{successful:1,skipped:0});
await pg.exec("ROLLBACK");
assert.deepEqual((await callCap(fresh,"read")).progress,{successful:0,skipped:0});
assert.deepEqual((await callCap(good,"read")).receipt,receipt);
await pg.exec("SET SESSION AUTHORIZATION postgres");
assert.equal((await pg.query("select session_user")).rows[0].session_user,"postgres");
await pg.query("update public.farm_v2_friend_batch_candidate_scope_v1 set farm_source=repeat('a',39)||'b' where marker=$1",[marker]);
await pg.exec("SET SESSION AUTHORIZATION "+runtime);
await assert.rejects(callCap(good,"read"),/FARM_FRIEND_JOURNAL_CAPABILITY_DENIED/);
await pg.exec("RESET SESSION AUTHORIZATION");
console.log("FARM_FRIEND_JOURNAL_SCOPED_LOGIN_PGLITE_PASS role_bound=1 scope_bound=1 source_rotation_denied=1 expired_denied=1 public_acl=1 private_tables_denied=4 internal_apply_denied=1 owner_sink_denied=1 rollback=1");

await pg.close();
