// Embedded isolated PostgreSQL proof. The one current-week setup row is fixture only.
import assert from 'node:assert/strict';import {readFileSync as read} from 'node:fs';
import {pathToFileURL} from 'node:url';import{isAbsolute}from'node:path';
const engine=process.env.TERRACE_QA_PGLITE_MODULE;
if(!engine||!isAbsolute(engine)||process.env.TERRACE_HARMONY_PROOF!=='local-in-memory-only')throw Error('Isolated engine required');
const {PGlite}=await import(pathToFileURL(engine).href); const d=new PGlite();
const t='00000000-0000-4000-8000-000000000001';
try{
await d.exec(`create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
create table farm_v2_terrace.live_team_scores_v1(week date,team_id uuid,harmony int not null,primary key(week,team_id));
create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;`);
await d.exec(read('docs/sql/candidates/terrace-harmony-prospective-time.candidate.sql','utf8'));
const w=(await d.query("select date_trunc('week',now() at time zone 'Asia/Taipei'-interval '5 hours')::date::text w")).rows[0].w;
await assert.rejects(d.query('insert into farm_v2_terrace.harmony_time_weeks_v1(week) values($1)',[w]),/FUTURE_EMPTY_WEEK/);
await d.query('insert into farm_v2_terrace.harmony_time_weeks_v1(week) values($1::date+7)',[w]);
await assert.rejects(d.query('insert into farm_v2_terrace.live_team_scores_v1 values($1::date+7,$2,10)',[w,t]),/OUTSIDE_WEEK/);
await d.query('insert into farm_v2_terrace.live_team_scores_v1 values($1::date-7,$2,10)',[w,t]);
assert.equal((await d.query('select count(*)::int n from farm_v2_terrace.harmony_score_reached_v1')).rows[0].n,0);
await d.exec('alter table farm_v2_terrace.harmony_time_weeks_v1 disable trigger harmony_time_register_v1');
await d.query("insert into farm_v2_terrace.harmony_time_weeks_v1 values($1,$1::date-1)",[w]);
await d.exec('alter table farm_v2_terrace.harmony_time_weeks_v1 enable trigger harmony_time_register_v1');
await d.query('insert into farm_v2_terrace.team_weeks_v1 values($1,$2)',[w,t]);
const strike=async n=>d.query(`insert into farm_v2_terrace.live_team_scores_v1 values($1,$2,$3)
 on conflict(week,team_id) do update set harmony=live_team_scores_v1.harmony+excluded.harmony`,[w,t,n]);
const marks=async()=>(await d.query('select value::int,reached_at from farm_v2_terrace.harmony_score_reached_v1 order by value')).rows;
await strike(80);const first=(await marks())[0].reached_at;await strike(0);
assert.deepEqual(await marks(),[{value:80,reached_at:first}]);
await strike(50);assert.deepEqual((await marks()).map(r=>r.value),[80,130]);
await d.exec('begin');await strike(20);await d.exec('rollback');
assert.deepEqual((await marks()).map(r=>r.value),[80,130]);
await assert.rejects(strike(-1),/SOURCE_IMMUTABLE/);
await assert.rejects(d.query("delete from farm_v2_terrace.live_team_scores_v1 where week=$1",[w]),/SOURCE_IMMUTABLE/);
await assert.rejects(d.exec("truncate farm_v2_terrace.live_team_scores_v1"),/SOURCE_IMMUTABLE/);
assert.equal((await d.query("select has_table_privilege('farm_v2_runtime','farm_v2_terrace.harmony_score_reached_v1','INSERT') p")).rows[0].p,false);
console.log('HARMONY_PROSPECTIVE_TIME_PASS real clock, future registration, no backfill, persisted score, first-reached exact, rollback, write guards');
}finally{await d.close()}
