// Local prospective-freeze proof. Closed-week rows are explicit isolated setup.
import assert from 'node:assert/strict';import{readFileSync as read}from'node:fs';import{pathToFileURL}from'node:url';import{isAbsolute}from'node:path';
const engine=process.env.TERRACE_QA_PGLITE_MODULE;
if(!engine||!isAbsolute(engine)||process.env.TERRACE_HARMONY_PROOF!=='local-in-memory-only')throw Error('Isolated engine required');
const {PGlite}=await import(pathToFileURL(engine).href);const d=new PGlite();const ids=Array.from({length:7},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
try{
await d.exec(`create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
create table farm_v2_terrace.live_team_scores_v1(week date,team_id uuid,harmony int not null,primary key(week,team_id));
create table farm_v2_terrace.board_source_epochs_v1(week date primary key,canonical_source_version text);
create table farm_v2_terrace.board_team_scores_v1(week date,team_id uuid,team_name text,primary key(week,team_id));
create table farm_v2_terrace.ordinary_team_identity_v1(week date,team_id uuid primary key,name_key text,display_name text);
create table farm_v2_terrace.name_deed_finalized_harmony_evidence_v1(week date,team_id uuid,name_key text,place int,board text,settlement_sha text,finalized_at timestamptz,primary key(week,team_id));
create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;`);
for(const f of ['terrace-harmony-prospective-time.candidate.sql','terrace-harmony-name-deed-freeze.candidate.sql'])await d.exec(read('docs/sql/candidates/'+f,'utf8'));
const w='2026-12-07',tie='2026-11-30',zero='2026-11-23',bad='2026-11-16';
const freeze=async week=>(await d.query('select farm_v2_terrace.freeze_harmony_name_deed_week_v1($1) r',[week])).rows[0].r;
assert.equal((await freeze('2099-12-21')).status,'not_due');
assert.equal((await freeze(w)).status,'source_unverified');
await d.exec(`alter table farm_v2_terrace.harmony_time_weeks_v1 disable trigger harmony_time_register_v1;
 alter table farm_v2_terrace.ordinary_team_identity_v1 disable trigger harmony_cutoff_name_v1;
 alter table farm_v2_terrace.live_team_scores_v1 disable trigger harmony_score_time_capture_v1;`);
for(const week of [w,tie,zero,bad]){
 await d.query("insert into farm_v2_terrace.harmony_time_weeks_v1 values($1,$1::date-1)",[week]);
 await d.query("insert into farm_v2_terrace.board_source_epochs_v1 values($1,'native-terrace-counters-v1')",[week]);
}
for(const [i,week,total,day] of [[0,w,120,2],[1,w,120,1],[2,w,70,1],[3,tie,100,1],[4,tie,100,1],[5,bad,100,1]]){
 const id=ids[i], label='Team '+i;
 await d.query('insert into farm_v2_terrace.team_weeks_v1 values($1,$2)',[week,id]);
 await d.query('insert into farm_v2_terrace.ordinary_team_identity_v1 values($1,$2,$3,$4)',[week,id,'key-'+i,label]);
 await d.query('insert into farm_v2_terrace.board_team_scores_v1 values($1,$2,$3)',[week,id,label]);
 await d.query('insert into farm_v2_terrace.live_team_scores_v1 values($1,$2,$3)',[week,id,total]);
 await d.query("insert into farm_v2_terrace.harmony_score_reached_v1 values($1,$2,$3,(($1::date+$4::int)+time '08:00') at time zone 'Asia/Taipei')",[week,id,i===5?total-1:total,day]);
}
await d.exec(`alter table farm_v2_terrace.harmony_time_weeks_v1 enable trigger harmony_time_register_v1;
 alter table farm_v2_terrace.ordinary_team_identity_v1 enable trigger harmony_cutoff_name_v1;
 alter table farm_v2_terrace.live_team_scores_v1 enable trigger harmony_score_time_capture_v1;`);
await assert.rejects(d.query("update farm_v2_terrace.ordinary_team_identity_v1 set name_key='changed' where team_id=$1",[ids[0]]),/CUTOFF_NAME_IMMUTABLE/);
assert.equal((await freeze(tie)).status,'exact_tie_unresolved');
assert.equal((await freeze(bad)).status,'source_unverified');
const empty=await freeze(zero);assert.equal(empty.status,'frozen');assert.equal(empty.count,0);
const f=await freeze(w);assert.equal(f.count,3);assert.deepEqual(await freeze(w),f);
const e=(await d.query('select name_key,place,settlement_sha from farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 order by place')).rows;
assert.deepEqual(e,[{name_key:'key-1',place:1,settlement_sha:f.sha256},{name_key:'key-0',place:2,settlement_sha:f.sha256},{name_key:'key-2',place:3,settlement_sha:f.sha256}]);
await assert.rejects(d.exec('delete from farm_v2_terrace.harmony_week_frozen_v1'),/immutable/);
console.log('HARMONY_FREEZE_PASS former-week native epoch, first reaches, true ties closed, max missing closed, zero, immutable digest replay');
}finally{await d.close()}
