const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const read=n=>fs.readFileSync('deploy/farm-v2-api/migrations/terrace-'+n+'-v1-up.sql','utf8');
const baseline=fs.readFileSync('lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql','utf8');
const display=cp.execFileSync('git',['show','a1c9a92b:lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql'],{encoding:'utf8'});
const ddl=baseline.slice(baseline.indexOf('CREATE TABLE'),baseline.indexOf('CREATE OR REPLACE FUNCTION'));
(async()=>{const d=new PGlite();try{
 await d.exec('create role anon;create role authenticated;create role farm_v2_runtime;create role service_role;'+ddl+display+
 ['grid-read','team-seats','live-counters','mutation-receipts','private-mark-effects','private-amplification'].map(read).join('\n'));
 const r=await d.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamptz)','EXECUTE') as allowed");
 assert.equal(r.rows[0].allowed,false);
 await d.exec(`
 BEGIN;
 DO $delta$
 DECLARE a uuid:='a1111111-1111-4111-8111-111111111111';t uuid:='a2222222-2222-4222-8222-222222222222';
 w date:='2026-12-14'; d timestamptz:='2026-12-14 08:00:05+08'; join_time timestamptz:=d-interval '5 seconds'; ret jsonb;
 BEGIN
  INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
  INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
  INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
   VALUES(w,t,1,a,1,join_time);
  INSERT INTO farm_v2_terrace.native_mark_effects_v1(actor_id,request_key,week,team_id,joined_at,talisman,activated_at,remaining)
   VALUES(a,'setup-t05',w,t,join_time,'T05',join_time,2);
  INSERT INTO public.farm_v2_terrace_treasure_ownership VALUES(a,'05',join_time);
  INSERT INTO public.farm_v2_terrace_treasure_edits(user_id,request_id,slot,piece,effective_at,receipt)
   VALUES(a,gen_random_uuid(),1,'05',join_time,'{}');
  ret:=farm_v2_terrace.resolve_native_amplification_v1(a,'native-strike',t,w,'mark',136,d);
  IF ret->>'status' IS DISTINCT FROM 'stacking_rule_pending'
   OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='setup-t05')<>2
   OR EXISTS(SELECT FROM farm_v2_terrace.native_primary_amplification_uses_v1)
  THEN RAISE EXCEPTION 'STACKING_REQUEST_LEAKED: %',ret; END IF;
 END $delta$;
 ROLLBACK;
 `);
 console.log('EXACT_NATIVE_T05_DING_REJECTS_WITHOUT_CONSUMPTION_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
