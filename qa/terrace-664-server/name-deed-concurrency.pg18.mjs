import assert from 'node:assert/strict';import {readFileSync as read}from'node:fs';import {createHash}from'node:crypto';import {createRequire}from'node:module';import {join}from'node:path';
assert.equal(process.env.TERRACE_NAME_DEED_CONCURRENT,'scram-loopback-only');
const source=process.env.TERRACE_QA_CORE_CRYSTAL_SQL;
const bytes=read(source);assert.equal(createHash('sha256').update(bytes).digest('hex'),'652f2b4b03339ca36e1663229523a72908b155de30e9685ef712c231b4d310f5');
const {Client}=createRequire(join(process.env.TERRACE_QA_DEPS,'package.json'))('pg');
const dbName='farm_name_deed_concurrent_explicit',port=Number(process.env.PGPORT);
assert.ok(Number.isInteger(port)&&port>=55000&&port<=55999);assert.ok(process.env.PGPASSWORD);
const connect=(database)=>new Client({host:'127.0.0.1',port,user:'postgres',password:process.env.PGPASSWORD,database,ssl:false,statement_timeout:12000});
const installer=connect('postgres');await installer.connect();
try{
const scope=(await installer.query("select host(inet_server_addr()) as h, current_setting('server_version_num')::int as v, (pg_control_system()).system_identifier::text as id")).rows[0];
assert.equal(scope.h,'127.0.0.1');assert.ok(scope.v>=180000&&scope.v<190000);assert.equal(scope.id,process.env.TERRACE_QA_CLUSTER_ID);
await installer.query('create database '+dbName);
} finally{await installer.end();}
const [db,c2,c3,c4]=Array.from({length:4},()=>connect(dbName));
await Promise.all([db,c2,c3,c4].map(c=>c.connect()));db.exec=(s)=>db.query(s);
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
const evidence=async (n,team=t,name='approved',future=false)=>db.query(`insert into farm_v2_terrace.name_deed_finalized_harmony_evidence_v1
values($1::date-$2::int,$3,$4,2,'harmony',repeat('f',64),case when $5 then now()+interval '1 week' else ($1::date-$2::int+7+time '08:00') at time zone 'Asia/Taipei' end)`,[w,n,team,name,future]);

await evidence(14);await evidence(42);await evidence(49);
const other='22000000-0000-4000-8000-000000000099';
await db.query("insert into auth.users values($1)",[other]);
await db.query("select public.core_wallet_apply_transaction($1,110,'crystal','credit','test-rival','qa_reward','fixture','qa_reward',NULL)",[other]);
const whole=(connection,actor=a)=>connection.query("select farm_v2_terrace.purchase_name_deed_v1($1,$2,$3,$4,'approved') as result",[actor,t,w,tenure]).then(x=>x.rows[0].result);
await db.query('begin');
try {
const first=await whole(db);assert.equal(first.status,'purchased');
const same=whole(c2), rival=whole(c3,other);same.catch(()=>{});rival.catch(()=>{});
let aBlocked=false,bBlocked=false;
for(let i=0;i<60&&!(aBlocked&&bBlocked);i++){
 const r=(await c4.query('select $1::int=any(pg_blocking_pids($2::int)) aa,$1::int=any(pg_blocking_pids($3::int)) bb',[db.processID,c2.processID,c3.processID])).rows[0];
 aBlocked||=r.aa;bBlocked||=r.bb;if(!(aBlocked&&bBlocked))await new Promise(r=>setTimeout(r,40));
}
assert.ok(aBlocked&&bBlocked,'both concurrent requests waited for original transaction');
await db.query('commit');
assert.deepEqual(await same,{status:'already_owned',transactionId:first.transactionId});
assert.deepEqual(await rival,{status:'name_already_owned'});
assert.deepEqual((await db.query("select owner_id::text,amount,free_crystal_amount,paid_crystal_amount from core_wallet_ledger where direction='debit'")).rows,[{owner_id:a,amount:99,free_crystal_amount:20,paid_crystal_amount:79}]);
assert.equal((await db.query('select crystal_balance from core_wallets where owner_id=$1',[other])).rows[0].crystal_balance,110);
assert.equal((await db.query('select count(*)::int n from farm_v2_terrace.name_deed_ownership_v1')).rows[0].n,1);
console.log('NAME_DEED_CONCURRENCY_PASS same actor and rival both blocked; once-only split debit; rival untouched');
} finally {await db.query('rollback').catch(()=>{});}
} finally {for(const c of [c4,c3,c2,db])await c.end();}
