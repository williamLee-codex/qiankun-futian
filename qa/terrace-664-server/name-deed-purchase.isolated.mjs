import assert from 'node:assert/strict';import {readFileSync as read}from'node:fs';import {createHash}from'node:crypto';import {pathToFileURL}from'node:url';import{isAbsolute}from'node:path';
const engine=process.env.TERRACE_QA_PGLITE_MODULE,source=process.env.TERRACE_QA_CORE_CRYSTAL_SQL;
if(process.env.TERRACE_NAME_DEED_PROOF!=='local-in-memory-only'||!engine||!source||!isAbsolute(engine)||!isAbsolute(source))throw Error('Explicit isolated paths required');
const bytes=read(source);assert.equal(createHash('sha256').update(bytes).digest('hex'),'652f2b4b03339ca36e1663229523a72908b155de30e9685ef712c231b4d310f5','exact exported wallet functions');
const {PGlite}=await import(pathToFileURL(engine).href),db=new PGlite();
const [a,t,t2]=Array.from({length:3},(_,i)=>'22000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
try{
await db.exec(`create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz,role text,role_ordinal int);
create table farm_v2_terrace.ordinary_team_identity_v1(week date,team_id uuid,name_key text,display_name text);
create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;
create function public.farm_v2_identity_active(uuid) returns boolean language sql as $$select exists(select from auth.users where id=$1)$$;
create function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean)
 language sql immutable set search_path=pg_catalog as $clock$
 with local_clock as(select p_now at time zone 'Asia/Taipei' as ts)
 select date_trunc('week',ts-interval '5 hours')::date,
 extract(isodow from ts)=1 and ts::time>=time '05:00' and ts::time<time '08:00' from local_clock
 $clock$;
 insert into auth.users values('${a}');`);
const base='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';
await db.exec(read(base+'0019_create_core_wallet_runtime.sql','utf8'));
await db.exec(read(base+'0143_dual_crystal_pools.sql','utf8'));
await db.exec(bytes.toString('utf8'));
for(const f of ['terrace-name-deed-authority.candidate.sql','terrace-name-deed-purchase.candidate.sql'])await db.exec(read('docs/sql/candidates/'+f,'utf8'));
const scope=(await db.query("select week::text w,weekly_closed, (clock_timestamp()-interval '1 min')::text tenure from farm_v2_terrace.week_clock_v1(now())")).rows[0];
if(scope.weekly_closed)throw Error('Run after the Taipei weekly closure');
const {w,tenure}=scope;
await db.query("insert into farm_v2_terrace.team_weeks_v1 select $1::date-7*g,$2 from generate_series(0,8) g",[w,t]);
await db.query("insert into farm_v2_terrace.team_weeks_v1 values($1::date-21,$2)",[w,t2]);
await db.query("insert into farm_v2_terrace.team_seats_v1 values($1,$2,$3,$4,'captain',1)",[w,t,a,tenure]);
await db.query("insert into farm_v2_terrace.ordinary_team_identity_v1 values($1,$2,'approved','Approved')",[w,t]);
await db.query("select public.core_wallet_apply_transaction($1,20,'crystal','credit','test-free','qa_reward','fixture','qa_reward',NULL)",[a]);
await db.query("select public.core_wallet_apply_transaction($1,90,'crystal','credit','test-paid','qa_top_up','fixture','paid_top_up',NULL)",[a]);
const purchase=async()=>(await db.query("select farm_v2_terrace.purchase_name_deed_v1($1,$2,$3,$4,'approved') as result",[a,t,w,tenure])).rows[0].result;
const evidence=async (n,team=t,name='approved',future=false)=>db.query(`insert into farm_v2_terrace.name_deed_finalized_harmony_evidence_v1
values($1::date-$2::int,$3,$4,2,'harmony',repeat('f',64),case when $5 then now()+interval '1 week' else ($1::date-$2::int+7+time '08:00') at time zone 'Asia/Taipei' end)`,[w,n,team,name,future]);
await evidence(14);await evidence(28,t,'different');await evidence(21,t2);await evidence(35,t,'approved',true);await evidence(42);
assert.equal((await purchase()).status,'finalized_evidence_required');
assert.deepEqual((await db.query("select crystal_balance from core_wallets where owner_id=$1",[a])).rows,[{crystal_balance:110}]);
await evidence(49);
await db.exec("create function public.qa_break_deed() returns trigger language plpgsql as $$begin raise exception 'QA_AFTER_DEBIT';end$$;create trigger qa_break_deed before insert on farm_v2_terrace.name_deed_ownership_v1 for each row execute function public.qa_break_deed()");
await assert.rejects(purchase(),/QA_AFTER_DEBIT/);
assert.equal((await db.query("select count(*)::int n from core_wallet_ledger where direction='debit'")).rows[0].n,0);
assert.equal((await db.query("select crystal_balance from core_wallets where owner_id=$1",[a])).rows[0].crystal_balance,110);
await db.exec("drop trigger qa_break_deed on farm_v2_terrace.name_deed_ownership_v1");
const buy=await purchase(),replay=await purchase();assert.equal(buy.status,'purchased');assert.deepEqual(replay,{status:'already_owned',transactionId:buy.transactionId});
assert.deepEqual((await db.query("select amount,free_crystal_amount,paid_crystal_amount from core_wallet_ledger where direction='debit'")).rows,[{amount:99,free_crystal_amount:20,paid_crystal_amount:79}]);
assert.deepEqual((await db.query("select crystal_balance from core_wallets where owner_id=$1",[a])).rows,[{crystal_balance:11}]);
assert.equal((await db.query("select count(*)::int n from farm_v2_terrace.name_deed_week_assignment_v1")).rows[0].n,0);
assert.equal((await db.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.purchase_name_deed_v1(uuid,uuid,date,timestamptz,text)','execute') as allowed")).rows[0].allowed,false);
console.log('NAME_DEED_PURCHASE_PASS: wrong team/name/future excluded, three weekly results, 99 free-first, exact replay, post-debit rollback, no assignment/ACL');
} catch(e){console.error(e.message,e.code,e.query?.slice(0,300));process.exitCode=1;} finally{await db.close()}
