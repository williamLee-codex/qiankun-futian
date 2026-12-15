\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION public.test_664_event_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_fixture.fail_664_auto',true)='yes' THEN RAISE EXCEPTION 'AUTO_664_FORCED_EVENT_FAILURE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_fail_664_event BEFORE INSERT ON farm_v2_terrace.auto_event_runs
 FOR EACH ROW EXECUTE FUNCTION public.test_664_event_failure();
DO $proof$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w date:='2027-08-02'; start_at timestamptz:='2027-08-02 08:00+08';
 tue timestamptz:='2027-08-03 05:00+08'; interactions text[]:=ARRAY['ambient-01','ambient-02','ambient-03'];
 z jsonb; retry jsonb; h jsonb; k uuid:=gen_random_uuid(); points int;
BEGIN
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(gen_random_uuid(),a);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,start_at,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',i=1 FROM generate_series(1,6) i;

 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 PERFORM terrace_spirit_qa.seal_import_664(t,w,terrace_tap_qa.grid_from_desktop_candidate(t,w));
 IF farm_v2_terrace.law_join_at(t,a,start_at)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,start_at)->>'status'<>'ok' THEN
  RAISE EXCEPTION 'AUTO_664_FIXTURE_JOIN'; END IF;
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'AUTO_664_FIXTURE_ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,start_at);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 -- Actual historical runner rejects the newly legal 120 plan; new worker must pick targets itself.
 IF to_regprocedure('terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamptz)') IS NULL THEN
  z:=farm_v2_terrace.auto_hit_run_at(t,a,w,'[{"layer":12,"slot":120}]'::jsonb,start_at);
  RAISE EXCEPTION 'AUTO_664_LEGACY_PLAN_REJECTED:%',z;
 END IF;
 z:=farm_v2_terrace.auto_hit_run_at(t,a,w,'[{"layer":12,"slot":1}]'::jsonb,start_at);
 IF z->>'status' IS DISTINCT FROM 'use_664_scheduler' THEN RAISE EXCEPTION 'AUTO_664_LEGACY_BYPASS:%',z; END IF;
 IF terrace_auto_664_qa.run_at(t,a,w,interactions,start_at-interval '1 second')->>'status'<>'weekly_closed'
 OR EXISTS(SELECT FROM terrace_auto_664_qa.candidates_at(w,start_at-interval '1 second',10,NULL,NULL))
 OR NOT EXISTS(SELECT FROM terrace_auto_664_qa.candidates_at(w,start_at,10,NULL,NULL) WHERE team_id=t AND actor_id=a)
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_daily_candidates_at(w,start_at,10,NULL,NULL) WHERE team_id=t AND actor_id=a)
 THEN RAISE EXCEPTION 'AUTO_664_MONDAY_BOUNDARY'; END IF;

 UPDATE farm_v2_terrace.auto_hit_opt_in SET enabled=false WHERE team_id=t AND actor_id=a;
 IF EXISTS(SELECT FROM terrace_auto_664_qa.candidates_at(w,start_at,10,NULL,NULL))
 OR terrace_auto_664_qa.run_at(t,a,w,interactions,start_at)->>'status'<>'not_enabled' THEN RAISE EXCEPTION 'AUTO_664_NO_OPT_IN'; END IF;
 UPDATE farm_v2_terrace.auto_hit_opt_in SET enabled=true WHERE team_id=t AND actor_id=a;

 -- Move only in the fixture to the last two tiles; the authoritative routes do the rest.
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=t AND week_key=w AND (layer<12 OR slot<119);
 UPDATE terrace_spirit_qa.tile SET hp=20 WHERE team_id=t AND week_key=w AND layer=12 AND slot IN (119,120);
 UPDATE farm_v2_terrace.week_runs SET layer=12,effective_progress=734 WHERE team_id=t AND week_key=w;
 z:=terrace_tap_qa.perform_authoritative_power(t,w,a,k,12,119,'manual',start_at);
 IF z->>'status'<>'ok' OR z->>'stamp_remaining'<>'2' THEN RAISE EXCEPTION 'AUTO_664_MANUAL_FIRST:%',z; END IF;

 BEGIN
  PERFORM set_config('terrace_fixture.fail_664_auto','yes',true);
  PERFORM terrace_auto_664_qa.run_at(t,a,w,interactions,start_at+interval '1 minute');
  RAISE EXCEPTION 'AUTO_664_FAULT_NOT_RAISED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'AUTO_664_FORCED_EVENT_FAILURE' THEN RAISE; END IF; END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=12 AND slot=120)<>20
 OR (SELECT layer FROM farm_v2_terrace.week_runs WHERE team_id=t AND week_key=w)<>12
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE team_id=t)
 OR EXISTS(SELECT FROM terrace_auto_664_qa.runs WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_event_runs WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND layer=12)
 THEN RAISE EXCEPTION 'AUTO_664_FAILED_BATCH_LEAK'; END IF;

 z:=terrace_auto_664_qa.run_at(t,a,w,interactions,start_at+interval '1 minute');
 IF z->>'status'<>'ok' OR z->>'hit_count'<>'2' OR z->>'interaction_count'<>'3'
 OR z->'hits'->0->>'slot'<>'120' OR z->'hits'->1->>'layer'<>'13'
 OR z->'hits'->1->>'team_points'<>'0' OR (z->'hits'->1->>'personal_points')::int NOT BETWEEN 30 AND 31
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND layer=12)<>1
 OR EXISTS(SELECT FROM terrace_auto_664_qa.candidates_at(w,start_at+interval '2 minutes',10,NULL,NULL) WHERE team_id=t)
 OR (SELECT stamp_hits FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND day_key=w AND seat_no=1)<>3
 OR (SELECT assist_hits FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND day_key=w AND seat_no=1)<>0
 THEN RAISE EXCEPTION 'AUTO_664_LAST_CELL_OR_STONE:%',z; END IF;
 retry:=terrace_auto_664_qa.run_at(t,a,w,interactions,start_at+interval '2 minutes');
 IF retry IS DISTINCT FROM z
 OR terrace_auto_664_qa.run_at(t,a,w,ARRAY['ambient-04','ambient-02','ambient-03'],start_at+interval '2 minutes')->>'status'<>'plan_conflict'
 OR terrace_tap_qa.perform_buzhou(t,w,a,gen_random_uuid(),start_at+interval '3 minutes')->>'status'<>'daily_limit'
 THEN RAISE EXCEPTION 'AUTO_664_DAILY_REPLAY_OR_LIMIT'; END IF;
 SELECT count(*) INTO points FROM terrace_personal_v2_qa.break_events(w,tue) e WHERE e.team_id=t AND e.player_id=a;
 IF points<>3 THEN RAISE EXCEPTION 'AUTO_664_PERSONAL_BREAK_BASIS:%',points; END IF;

 z:=terrace_auto_664_qa.run_at(t,a,w+1,interactions,tue);
 IF z->>'status'<>'ok' OR z->>'hit_count'<>'3' OR EXISTS(SELECT FROM jsonb_array_elements(z->'hits') v WHERE v->>'layer'<>'13' OR v->>'team_points'<>'0')
 THEN RAISE EXCEPTION 'AUTO_664_TUESDAY_BOUNDARY:%',z; END IF;
 IF has_function_privilege('authenticated','terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'AUTO_664_PUBLIC_ACCESS'; END IF;
 RAISE NOTICE 'PASS: Monday 08:00 / Tuesday 05:00, team opt-in, manual + scheduled cap 3, slot 120 into Gonggong, break points, no assists, replay and atomic event failure rollback';
END $proof$;
ROLLBACK;
