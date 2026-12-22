import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const baseline = execFileSync("git", ["show","HEAD:artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql"],{encoding:"utf8"});
const sql = readFileSync(new URL("../../docs/sql/candidates/core-farm-friend-release-fence.candidate.sql",import.meta.url),"utf8");
const uid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const day = Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const child = (n,kind) => [uid(1),uid(2),uid(n),uid(n+1),"farm-"+kind.toLowerCase()+"-all:"+day+":"+uid(n+2),kind,uid(500),day];
const begin = (n,kind) => db.query("select farm_core_friend_fence_release.begin_child($1,$2,$3,$4,$5,$6,$7,$8)",child(n,kind));
const remove = (n) => db.query("delete from public.platform_friendships where user_a_id=$1 and user_b_id=$2",[uid(1),uid(n)]);
try {
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema core;
 create table auth.users(id uuid primary key,banned_until timestamptz,deleted_at timestamptz);
 create table core.users(auth_user_id uuid primary key,status text,deleted_at timestamptz);
 create table public.platform_friendships(user_a_id uuid, user_b_id uuid,status text, primary key(user_a_id,user_b_id));
 create table public.farm_v2_paid_operations(id uuid primary key,state text);
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as
 'select exists(select from auth.users a join core.users c on c.auth_user_id=a.id where a.id=$1 and a.deleted_at is null and coalesce(a.banned_until,now())<=now() and c.status=''active'' and c.deleted_at is null)';
 create function public.farm_v2_effective_paid_crystals(uuid) returns int language sql as 'select 0';
 create function public.farm_v2_begin_paid_operation(uuid,uuid,text,text) returns jsonb language sql as
 'insert into public.farm_v2_paid_operations values ($2,''OPEN'') on conflict do nothing; select ''{"effectivePaidCrystals":0}''::jsonb';
 create function public.farm_v2_end_paid_operation(uuid,uuid) returns void language sql as
 'update public.farm_v2_paid_operations set state=''SETTLED'' where id=$2';
 `);
 await db.exec(baseline);
 await assert.rejects(db.exec(sql),/FARM_CORE_FRIEND_FENCE_REVIEW_REQUIRED/);
 await db.exec("rollback; set farm_v2.friend_core_fence_release_install='reviewed-candidate'");
 await db.exec(sql);
 await assert.rejects(begin(100,"ASSIST"),/FARM_FRIEND_BATCH_DISABLED/);
 await db.exec("set role service_role");
 await assert.rejects(begin(100,"ASSIST"), /permission denied/);
 await db.exec("reset role");
 for (let i=1;i<=51;i++){
   await db.query("insert into auth.users(id) values ($1)",[uid(i)]);
   await db.query("insert into core.users values ($1,'active')",[uid(i)]);
   if (i>1 && i<31) await db.query("insert into public.platform_friendships values ($1,$2,'active')",[uid(1),uid(i)]);
 }
 await db.exec("update farm_core_friend_fence_release.activation set enabled=true");
 await assert.rejects(begin(100,"ASSIST"),/FRIEND_BATCH_LOCKED/);
 await db.query("insert into public.platform_friendships values ($1,$2,'active')",[uid(1),uid(31)]);
 await begin(100,"ASSIST");
 await assert.rejects(begin(110,"ASSIST"),/FARM_BATCH_MEMBERSHIP_BUSY/);
 await assert.rejects(remove(31),/FARM_BATCH_MEMBERSHIP_BUSY/);
 await assert.rejects(db.query("update core.users set auth_user_id=$1 where auth_user_id=$2",[uid(99),uid(31)]),/FARM_BATCH_MEMBERSHIP_BUSY/);
 await db.query("select public.farm_v2_end_paid_operation($1,$2)",[uid(1),uid(100)]);
 await assert.rejects(remove(31),/FARM_BATCH_MEMBERSHIP_BUSY/);
 await db.query("select public.farm_v2_end_paid_operation($1,$2)",[uid(2),uid(101)]);
 await remove(31);
 await assert.rejects(begin(110,"ASSIST"),/FRIEND_BATCH_LOCKED/);
 for (let i=31;i<=50;i++) await db.query("insert into public.platform_friendships values ($1,$2,'active')",[uid(1),uid(i)]);
 await assert.rejects(begin(120,"BORROW"),/FRIEND_BATCH_LOCKED/);
 await db.query("insert into public.platform_friendships values ($1,$2,'active')",[uid(1),uid(51)]);
 await begin(120,"BORROW");
 await db.exec("update farm_core_friend_fence_release.activation set enabled=false");
 await assert.rejects(remove(51),/FARM_BATCH_MEMBERSHIP_BUSY/);
 await db.query("select public.farm_v2_end_friend_operation($1,$2,$3,$4)",child(120,"BORROW").slice(0,4));
 await remove(51);
 console.log("CORE_FRIEND_CANDIDATE_PASS: ACL, kill switch, 29/30 and 49/50, off-target deletion and identity reassignment, single actor, half/full settlement");
} finally { await db.close(); }
