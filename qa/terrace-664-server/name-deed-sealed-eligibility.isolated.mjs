// Local-only checks for zero eligibility and rejection of owner-typed evidence.
import assert from 'node:assert/strict';import{readFileSync as read}from'node:fs';
import{pathToFileURL}from'node:url';import{isAbsolute}from'node:path';
const engine=process.env.TERRACE_QA_PGLITE_MODULE;
if(!engine||!isAbsolute(engine)||process.env.TERRACE_NAME_DEED_PROOF!=='local-in-memory-only')throw Error('Isolated engine required');
const {PGlite}=await import(pathToFileURL(engine).href);const d=new PGlite();
const a='00000000-0000-4000-8000-000000000001',t='00000000-0000-4000-8000-000000000002';
try{
await d.exec(`create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
 create table public.core_wallet_ledger(id uuid primary key);
 create table public.core_wallets(owner_id uuid primary key,status text);
 create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
 create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz,role text,role_ordinal int);
 create table farm_v2_terrace.ordinary_team_identity_v1(week date,team_id uuid,name_key text,display_name text);
 create table farm_v2_terrace.harmony_time_weeks_v1(week date primary key);
 create table farm_v2_terrace.harmony_week_frozen_v1(week date primary key,cutoff timestamptz,finalized_at timestamptz,ranking jsonb,sha256 text);
 create table farm_v2_terrace.board_source_epochs_v1(week date primary key,canonical_source_version text);
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as $$select true$$;
 create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;
 create function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean)
 language sql immutable set search_path=pg_catalog as $clock$
 with lc as(select p_now at time zone 'Asia/Taipei' ts)
 select date_trunc('week',ts-interval '5 hours')::date,
 extract(isodow from ts)=1 and ts::time>=time '05:00' and ts::time<time '08:00' from lc $clock$;`);
for(const f of ['terrace-name-deed-authority.candidate.sql','terrace-name-deed-purchase.candidate.sql','terrace-name-deed-sealed-eligibility.candidate.sql'])await d.exec(read('docs/sql/candidates/'+f,'utf8'));
const {w,at,tenure}=(await d.query("select week::text w, (now())::text at,(now()-interval '10 min')::text tenure from farm_v2_terrace.week_clock_v1(now())")).rows[0];
await d.query('insert into farm_v2_terrace.team_weeks_v1 select $1::date+7*g,$2 from generate_series(-3,0) g',[w,t]);
await d.query("insert into farm_v2_terrace.team_seats_v1 values($1,$2,$3,$4,'captain',1)",[w,t,a,tenure]);
await d.query("insert into farm_v2_terrace.ordinary_team_identity_v1 values($1,$2,'approved','Approved')",[w,t]);
const e=async()=>(await d.query("select farm_v2_terrace.read_name_deed_eligibility_v1($1,$2,$3,$4,'approved',$5) r",[a,t,w,tenure,at])).rows[0].r;
const buy=async()=>(await d.query("select farm_v2_terrace.purchase_name_deed_v1($1,$2,$3,$4,'approved') r",[a,t,w,tenure])).rows[0].r;
const zero={status:'finalized_evidence_required',qualifyingWeeks:0,qualifies:false};
assert.deepEqual(await e(),zero);
await d.query(`insert into farm_v2_terrace.name_deed_finalized_harmony_evidence_v1
select w.week,w.team_id,'approved',1,'harmony',repeat('f',64),(w.week+7+time '08:00') at time zone 'Asia/Taipei'
from farm_v2_terrace.team_weeks_v1 w where w.week<$1`,[w]);
assert.deepEqual(await e(),zero);assert.deepEqual(await buy(),zero);
await d.query('insert into farm_v2_terrace.harmony_time_weeks_v1 select week from farm_v2_terrace.team_weeks_v1 where week<$1',[w]);
await d.query("insert into farm_v2_terrace.board_source_epochs_v1 select week,'native-terrace-counters-v1' from farm_v2_terrace.harmony_time_weeks_v1");
await d.query(`insert into farm_v2_terrace.harmony_week_frozen_v1
select e.week,(e.week+7+time '05:00') at time zone 'Asia/Taipei',e.finalized_at,
jsonb_build_array(jsonb_build_object('teamId',e.team_id,'nameKey',e.name_key,'place',1,'value',100)),e.settlement_sha
from farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 e`);
assert.deepEqual(await e(),zero);assert.deepEqual(await buy(),zero);
assert.equal((await d.query('select enabled from farm_v2_terrace.name_deed_purchase_gate_v1')).rows[0].enabled,false);
assert.equal((await d.query('select count(*)::int n from public.core_wallet_ledger')).rows[0].n,0);
console.log('NAME_DEED_SEALED_ELIGIBILITY_PASS explicit zero, manually typed rows rejected, bogus freeze digest rejected, no spend, gate off');
}finally{await d.close()}
