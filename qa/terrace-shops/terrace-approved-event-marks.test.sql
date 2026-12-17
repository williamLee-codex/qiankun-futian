\ir ../../lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-seat-mark-law-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-event-marks-v1-up.sql

CREATE FUNCTION pg_temp.mark_fixture_outcome(p_user uuid,p_team uuid,p_key text,p_tier text,p_code text,p_title text,p_at timestamptz)
RETURNS void LANGUAGE plpgsql AS $fixture$
DECLARE c record;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(p_user,p_key,p_team,c.week,1,'event','{"ambient":"ambient-01"}',
  jsonb_build_object('status','ok','event',jsonb_build_object('sprite_code',p_code,'label',p_title,
   'at',floor(extract(epoch FROM p_at)*1000)::bigint,'event_id',gen_random_uuid(),'tier',
   array_position(ARRAY['initial','resonance','manifest','descent'],p_tier))));
 INSERT INTO farm_v2_terrace.native_event_interactions_v1
 VALUES(p_user,p_key,c.week,p_team,c.day,'ambient-01',p_tier,NULL,false,p_at);
END $fixture$;
BEGIN;
DO $native$
DECLARE
 a uuid:='d6900000-0000-4000-8000-000000000011'; b uuid:='d6900000-0000-4000-8000-000000000012';
 newcomer uuid:='d6900000-0000-4000-8000-000000000013';
 t uuid:='d6900000-0000-4000-8000-000000000001'; other uuid:='d6900000-0000-4000-8000-000000000002';
 c record; moment timestamptz:=clock_timestamp(); next_at timestamptz; consent jsonb; again jsonb;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(moment);
 IF c.weekly_closed THEN RAISE EXCEPTION 'RUN_EVENT_MARK_QA_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 IF EXISTS(SELECT FROM (VALUES('authenticated'),('anon'),('service_role'),('farm_v2_runtime')) roles(r)
  WHERE has_function_privilege(r,'farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)','EXECUTE'))
 THEN RAISE EXCEPTION 'EVENT_MARK_ACCESS_BROADENED'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(c.week);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(c.week,t),(c.week,other);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(c.week,t,1,a,1,moment),(c.week,t,2,b,1,moment),(c.week,t,3,NULL,NULL,NULL),(c.week,other,1,a,2,moment);
 PERFORM pg_temp.mark_fixture_outcome(a,t,'first-team','initial','initial-05','天降甘霖',moment);
 consent:=farm_v2_terrace.credit_native_event_marks_v1(a,'first-team',t,c.week,1::smallint);
 again:=farm_v2_terrace.credit_native_event_marks_v1(a,'first-team',t,c.week,1::smallint);
 IF consent->>'recipient_count' IS DISTINCT FROM '2' OR again IS DISTINCT FROM consent
 THEN RAISE EXCEPTION 'EVENT_TEAM_FIRST_RECEIPT_OR_REPLAY'; END IF;

 next_at:=clock_timestamp();
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=newcomer,seated_at=next_at WHERE (week,team_id,seat_no)=(c.week,t,2);
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b,occupant_team_lane=1,seated_at=next_at WHERE (week,team_id,seat_no)=(c.week,t,3);
 PERFORM pg_temp.mark_fixture_outcome(a,t,'second-team','descent','descent-02','天恩普降',next_at);
 consent:=farm_v2_terrace.credit_native_event_marks_v1(a,'second-team',t,c.week,1::smallint);
 IF consent->>'recipient_count' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'DAILY_TEAM_LIMIT_RESET_AFTER_MOVING_SEAT'; END IF;
 PERFORM pg_temp.mark_fixture_outcome(a,t,'third-team','resonance','resonance-03','天地同心',next_at);
 consent:=farm_v2_terrace.credit_native_event_marks_v1(a,'third-team',t,c.week,1::smallint);
 IF consent->>'recipient_count' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'SAME_DAY_TEAM_MARK_DUPLICATED'; END IF;

 PERFORM pg_temp.mark_fixture_outcome(a,other,'other-team','manifest','manifest-02','紫氣東來',next_at);
 consent:=farm_v2_terrace.credit_native_event_marks_v1(a,'other-team',other,c.week,1::smallint);
 IF consent->>'recipient_count' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'TEAM_MARK_WRONGLY_CROSSED_TEAMS'; END IF;
 PERFORM pg_temp.mark_fixture_outcome(a,t,'personal','descent','descent-05','天人合一',next_at);
 consent:=farm_v2_terrace.credit_native_event_marks_v1(a,'personal',t,c.week,1::smallint);
 IF consent->>'recipient_count' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'EVENT_PERSONAL_MARK_WRONGLY_SHARED'; END IF;

 IF (SELECT sum(marks) FROM farm_v2_terrace.native_seat_mark_entries_v1 WHERE (week,team_id,seat_no)=(c.week,t,1)) IS DISTINCT FROM 6::bigint
 OR (SELECT sum(marks) FROM farm_v2_terrace.native_seat_mark_entries_v1 WHERE (week,team_id,seat_no)=(c.week,t,2)) IS DISTINCT FROM 2::bigint
 OR EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 WHERE (week,team_id,seat_no)=(c.week,t,3))
 OR (SELECT count(*) FROM farm_v2_terrace.native_seat_mark_entries_v1)<>5
 OR EXISTS(SELECT FROM farm_v2_terrace.live_actor_team_scores_v1)
 THEN RAISE EXCEPTION 'EVENT_MARK_SEAT_OR_ACTOR_DRIFT'; END IF;
END $native$;
ROLLBACK;

BEGIN;
DO $carry$
DECLARE a uuid:='d6900000-0000-4000-8000-000000000011'; t uuid:='d6900000-0000-4000-8000-000000000003';
 c record; moment timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(moment);
 IF c.weekly_closed THEN RAISE EXCEPTION 'RUN_EVENT_MARK_QA_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(c.week);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(c.week,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at) VALUES(c.week,t,1,a,1,moment);
 INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at) VALUES(a,'04',moment);
 PERFORM public.farm_v2_terrace_treasure_edit_at(a,gen_random_uuid(),1,'04',moment);
 PERFORM pg_temp.mark_fixture_outcome(a,t,'scroll','initial','initial-01','靈泉洗心',moment);
 BEGIN
  PERFORM farm_v2_terrace.credit_native_event_marks_v1(a,'scroll',t,c.week,1::smallint);
  RAISE EXCEPTION 'EVENT_SCROLL_WITHOUT_CARRY_OVERPAID_OR_UNDERPAID';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_EVENT_MARK_CARRY_AUTHORITY_REQUIRED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.native_event_mark_settlements_v1)
 THEN RAISE EXCEPTION 'EVENT_SCROLL_FAILURE_LEAKED_MARKS'; END IF;
END $carry$;
ROLLBACK;
SELECT 'FARM_TERRACE_NATIVE_EVENT_MARK_CAP_AND_SEAT_LAW_PG16_PASS';
