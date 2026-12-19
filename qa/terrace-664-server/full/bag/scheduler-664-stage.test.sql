BEGIN;
CREATE FUNCTION terrace_tap_qa.scheduler_late_fail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.scheduler_force',true)='yes' THEN
  IF (SELECT count(*) FROM terrace_tap_qa.power_receipt WHERE (team_id,actor_id)=(NEW.team_id,NEW.actor_id))<>2
  OR NEW.receipt->>'stop_reason' IS DISTINCT FROM 'buzhou_unavailable'
  THEN RAISE EXCEPTION 'SCHEDULER_FAILPOINT_TOO_EARLY'; END IF;
  RAISE EXCEPTION 'SCHEDULER_EXPECTED_LATE_FAILURE';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER scheduler_late_fail BEFORE INSERT ON farm_v2_terrace.auto_hit_runs
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.scheduler_late_fail();
DO $$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w date:='2027-06-07'; atx timestamptz:='2027-06-07 08:15+08';
 k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid();
 z jsonb; auto_res jsonb; ht int; geom jsonb; boxes int;
BEGIN
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,atx,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(gen_random_uuid(),a);
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active) SELECT a::text,i,'EMPTY',i=1 FROM generate_series(1,6) i;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 geom:=terrace_tap_qa.grid_from_desktop_candidate(t,w);
 IF terrace_spirit_qa.seal_import_664(t,w,geom)<>664
 OR farm_v2_terrace.law_join_at(t,a,atx)<>'ok'
 OR terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready'
 OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'STAGE_ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,atx);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 UPDATE terrace_spirit_qa.tile SET hp=CASE WHEN (layer,slot)=(12,120) THEN 60 ELSE 0 END WHERE team_id=t AND week_key=w;
 UPDATE farm_v2_terrace.week_runs SET layer=12,effective_progress=734 WHERE team_id=t AND week_key=w;

 z:=terrace_tap_qa.scheduler_664_at(t,a,w,w+time '05:05' AT TIME ZONE 'Asia/Taipei');
 IF z->>'status' IS DISTINCT FROM 'weekly_closed' THEN RAISE EXCEPTION 'SCHEDULER_CLOSED:%',z; END IF;
 z:=terrace_tap_qa.scheduler_664_at(t,a,w-1,atx);
 IF z->>'status' IS DISTINCT FROM 'stale_day' THEN RAISE EXCEPTION 'SCHEDULER_STALE:%',z; END IF;
 UPDATE farm_v2_terrace.auto_hit_opt_in SET enabled=false WHERE (team_id,actor_id)=(t,a);
 z:=terrace_tap_qa.scheduler_664_at(t,a,w,atx);
 IF z->>'status' IS DISTINCT FROM 'not_enabled' OR EXISTS(SELECT FROM farm_v2_terrace.auto_hit_runs WHERE team_id=t)
 THEN RAISE EXCEPTION 'SCHEDULER_DISABLED:%',z; END IF;
 UPDATE farm_v2_terrace.auto_hit_opt_in SET enabled=true WHERE (team_id,actor_id)=(t,a);
 BEGIN
  PERFORM set_config('terrace_tap.scheduler_force','yes',true);
  PERFORM terrace_tap_qa.scheduler_664_at(t,a,w,atx);
  RAISE EXCEPTION 'SCHEDULER_FAILPOINT_NOT_REACHED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'SCHEDULER_EXPECTED_LATE_FAILURE' THEN RAISE; END IF;
 END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(t,w,12,120))<>60
 OR EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE team_id=t)
 OR EXISTS(SELECT FROM terrace_tap_qa.power_receipt WHERE team_id=t)
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=t)
 OR EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=a)
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hit_runs WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE (team_id,week_key,layer)=(t,w,12))
 THEN RAISE EXCEPTION 'SCHEDULER_PARTIAL_COMMIT'; END IF;
 z:=terrace_tap_qa.scheduler_664_at(t,a,w,atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'applied' IS DISTINCT FROM '2'
 OR z->>'stop_reason' IS DISTINCT FROM 'buzhou_unavailable'
 OR z->'hits'->0->>'slot' IS DISTINCT FROM '120' OR z->'hits'->1->>'slot' IS DISTINCT FROM '120'
 OR terrace_tap_qa.scheduler_664_at(t,a,w,atx) IS DISTINCT FROM z
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE team_id=t)
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE (team_id,week_key,layer)=(t,w,12))<>1
 THEN RAISE EXCEPTION 'SCHEDULER_REAL_PATH:%',z; END IF;
 z:=terrace_tap_qa.scheduler_664_at(t,a,w+1,atx+interval '1 day');
 IF z->>'status' IS DISTINCT FROM 'buzhou_unavailable' OR EXISTS(SELECT FROM farm_v2_terrace.auto_hit_runs WHERE team_id=t AND day_key=w+1)
 THEN RAISE EXCEPTION 'SCHEDULER_BUZHOU:%',z; END IF;
 -- Persisted inherited daily stamp usage is the quota authority, not legacy hit count.
 INSERT INTO farm_v2_terrace.law_seat_day(team_id,week_key,seat_no,day_key,stamp_hits,assist_hits,marks,attained_at)
 SELECT t,w,seat_no,w+1,3,0,3,atx+interval '1 day' FROM farm_v2_terrace.law_seats WHERE (team_id,week_key,occupant)=(t,w,a);
 z:=terrace_tap_qa.scheduler_664_at(t,a,w+1,atx+interval '1 day');
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'initial_remaining' IS DISTINCT FROM '0'
 OR z->>'stop_reason' IS DISTINCT FROM 'daily_limit' OR terrace_tap_qa.scheduler_664_at(t,a,w+1,atx+interval '1 day') IS DISTINCT FROM z
 THEN RAISE EXCEPTION 'SCHEDULER_EXHAUSTED:%',z; END IF;
 IF has_function_privilege('authenticated','terrace_tap_qa.scheduler_664(uuid,uuid,date)','EXECUTE')
 OR has_function_privilege('anon','terrace_tap_qa.scheduler_664(uuid,uuid,date)','EXECUTE')
 OR has_function_privilege('terrace_664_scheduler_stage','terrace_tap_qa.scheduler_664_at(uuid,uuid,date,timestamptz)','EXECUTE')
 OR has_table_privilege('terrace_664_scheduler_stage','farm_v2_terrace.auto_hit_runs','INSERT')
 THEN RAISE EXCEPTION 'SCHEDULER_PRIVILEGE'; END IF;
 RAISE NOTICE 'PASS scheduler serialized 120 picks, seat exhaustion, opt-in, close/stale checks, native full rollback, exact replay, phase13 fail closed';
END $$;
SET LOCAL ROLE terrace_664_scheduler_stage;
DO $$ DECLARE z jsonb; BEGIN
 z:=terrace_tap_qa.scheduler_664(gen_random_uuid(),gen_random_uuid(),date '1900-01-01');
 IF z->>'status' NOT IN ('stale_day','weekly_closed') THEN RAISE EXCEPTION 'SCHEDULER_ROLE_CLOCK:%',z; END IF;
 RAISE NOTICE 'PASS scheduler role uses database clock and private function cannot be called with a fabricated timestamp';
END $$;
ROLLBACK;
