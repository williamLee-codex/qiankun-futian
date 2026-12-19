\set ON_ERROR_STOP on
BEGIN;
-- A rollback-only clock seam. The implementation binds to database wall clock.
CREATE OR REPLACE FUNCTION terrace_tap_qa.rank_recovery_clock() RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT current_setting('terrace_fixture.recovery_clock',true)::timestamptz
$$;
DO $proof$
DECLARE
 w date:='2027-04-05'; badw date:='2027-04-19'; unarmed date:='2027-05-03'; roster_w date:='2027-05-17';
 clean_first timestamptz:='2027-04-05 08:01+08'; last_hit timestamptz:='2027-04-12 04:59:59+08';
 cutoff timestamptz:='2027-04-12 05:00+08'; late timestamptz:='2027-04-12 08:30+08';
 bad_first timestamptz:='2027-04-19 08:01+08'; bad_late timestamptz:='2027-04-26 07:00+08';
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
 clean uuid:=gen_random_uuid(); changed uuid:=gen_random_uuid(); without_evidence uuid:=gen_random_uuid(); roster_team uuid:=gen_random_uuid();
 r jsonb; frozen jsonb;
BEGIN
 PERFORM set_config('terrace_fixture.recovery_clock',(clean_first-interval '1 day')::text,true);
 IF to_regprocedure('terrace_tap_qa.arm_rank_recovery(date)') IS NOT NULL THEN
  IF terrace_tap_qa.arm_rank_recovery(w)->>'status' IS DISTINCT FROM 'armed' THEN RAISE EXCEPTION 'CLEAN_ARM'; END IF;
 END IF;
 PERFORM set_config('terrace_fixture.recovery_clock',clean_first::text,true);
 PERFORM terrace_tap_qa.team_proof_fixture(clean,a,w,clean_first,true);
 INSERT INTO farm_v2_terrace.rank_actor_fixture_profiles VALUES(a,'原本暱稱',NULL);
 PERFORM set_config('terrace_fixture.recovery_clock',last_hit::text,true);
 r:=terrace_tap_qa.perform_authoritative_power(clean,w,a,gen_random_uuid(),1,1,'manual',last_hit);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'dealt' IS DISTINCT FROM '30' THEN RAISE EXCEPTION 'CLEAN_LAST_HIT:%',r; END IF;
 PERFORM set_config('terrace_fixture.recovery_clock',late::text,true);
 INSERT INTO farm_v2_terrace.rank_actor_fixture_profiles VALUES(other,'無關玩家',NULL);
 r:=farm_v2_terrace.terrace_rank_settle_at(w,late);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'mode' IS DISTINCT FROM 'spirit_effective_damage_test'
 OR r->>'cutoff_at' IS DISTINCT FROM to_jsonb(cutoff)#>>'{}'
 THEN RAISE EXCEPTION 'LATE_SETTLEMENT_EXPECTED:%',r; END IF;
 frozen:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,late);
 IF frozen->'rows'->0->>'score' IS DISTINCT FROM '30' OR frozen->>'reward' IS NOT NULL
 OR (farm_v2_terrace.terrace_rank_read_at(a,'personal',w,late))->'rows'->0->>'nickname' IS DISTINCT FROM '原本暱稱'
 THEN RAISE EXCEPTION 'LATE_TEAM_OR_PERSONAL:%',frozen; END IF;
 UPDATE farm_v2_terrace.rank_actor_fixture_profiles SET nickname='結算後改名' WHERE actor_id=a;
 IF farm_v2_terrace.terrace_rank_settle_at(w,late+interval '1 hour') IS DISTINCT FROM r
 OR farm_v2_terrace.terrace_rank_read_at(a,'team',w,late) IS DISTINCT FROM frozen
 OR (farm_v2_terrace.terrace_rank_read_at(a,'personal',w,late))->'rows'->0->>'nickname' IS DISTINCT FROM '原本暱稱'
 THEN RAISE EXCEPTION 'ARCHIVE_ALREADY_FROZEN'; END IF;

 PERFORM set_config('terrace_fixture.recovery_clock',(bad_first-interval '1 day')::text,true);
 IF terrace_tap_qa.arm_rank_recovery(badw)->>'status' IS DISTINCT FROM 'armed' THEN RAISE EXCEPTION 'CHANGED_ARM'; END IF;
 PERFORM set_config('terrace_fixture.recovery_clock',bad_first::text,true);
 PERFORM terrace_tap_qa.team_proof_fixture(changed,b,badw,bad_first,true);
 INSERT INTO farm_v2_terrace.rank_actor_fixture_profiles VALUES(b,'原名',NULL);
 PERFORM set_config('terrace_fixture.recovery_clock',bad_late::text,true);
 UPDATE farm_v2_terrace.rank_actor_fixture_profiles SET nickname='變更後' WHERE actor_id=b;
 UPDATE farm_v2_terrace.rank_actor_fixture_profiles SET nickname='原名' WHERE actor_id=b;
 r:=farm_v2_terrace.terrace_rank_settle_at(badw,bad_late);
 IF r->>'status' IS DISTINCT FROM 'historical_inputs_changed' OR EXISTS(SELECT FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=badw)
 THEN RAISE EXCEPTION 'MUTATED_VERSION_MUST_NOT_FREEZE:%',r; END IF;

 PERFORM set_config('terrace_fixture.recovery_clock','2027-05-03 08:01+08',true);
 PERFORM terrace_tap_qa.team_proof_fixture(without_evidence,c,unarmed,'2027-05-03 08:01+08',true);
 IF terrace_tap_qa.arm_rank_recovery(unarmed)->>'status' IS DISTINCT FROM 'arming_window_closed'
 THEN RAISE EXCEPTION 'ARMING_MUST_PREDATE_OPEN'; END IF;
 PERFORM set_config('terrace_fixture.recovery_clock','2027-05-10 05:10+08',true);
 r:=farm_v2_terrace.terrace_rank_settle_at(unarmed,'2027-05-10 05:10+08');
 IF r->>'status' IS DISTINCT FROM 'historical_inputs_unavailable' THEN RAISE EXCEPTION 'WITHOUT_EVIDENCE_WROTE_SNAPSHOT:%',r; END IF;

 PERFORM set_config('terrace_fixture.recovery_clock','2027-05-16 12:00+08',true);
 IF terrace_tap_qa.arm_rank_recovery(roster_w)->>'status' IS DISTINCT FROM 'armed' THEN RAISE EXCEPTION 'ROSTER_ARM'; END IF;
 PERFORM set_config('terrace_fixture.recovery_clock','2027-05-17 08:01+08',true);
 PERFORM terrace_tap_qa.team_proof_fixture(roster_team,c,roster_w,'2027-05-17 08:01+08',true);
 PERFORM set_config('terrace_fixture.recovery_clock','2027-05-24 08:00+08',true);
 ALTER TABLE farm_v2_terrace.members DISABLE TRIGGER recovery_rank_input_change;
 r:=farm_v2_terrace.terrace_rank_settle_at(roster_w,'2027-05-24 08:00+08');
 IF r->>'status' IS DISTINCT FROM 'historical_inputs_unavailable' THEN RAISE EXCEPTION 'INCOMPLETE_WATCH:%',r; END IF;
 ALTER TABLE farm_v2_terrace.members ENABLE TRIGGER recovery_rank_input_change;
 UPDATE farm_v2_terrace.members SET active=false WHERE actor_id=c AND week_key=roster_w;
 r:=farm_v2_terrace.terrace_rank_settle_at(roster_w,'2027-05-24 08:00+08');
 IF r->>'status' IS DISTINCT FROM 'historical_inputs_changed' OR EXISTS(SELECT FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=roster_w)
 THEN RAISE EXCEPTION 'CHANGED_ROSTER_MUST_NOT_FREEZE:%',r; END IF;

 RAISE NOTICE 'PASS late settlement exact cutoff, score 30 incl final pre-cutoff hit, old nickname, unchanged reread, rejects changed-restored nicknames, changed roster, unarmed weeks and missing observation';
END $proof$;
ROLLBACK;
