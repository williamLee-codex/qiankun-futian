
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $$BEGIN IF to_regprocedure('terrace_tap_qa.perform_buzhou(uuid,date,uuid,uuid,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_MISSING'; END IF; END $$;
CREATE TABLE terrace_tap_qa.buzhou_roll_probe(actor uuid PRIMARY KEY,n int NOT NULL);
CREATE OR REPLACE FUNCTION terrace_chest.record_effective_tap(p_owner uuid,p_tap uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 INSERT INTO terrace_tap_qa.buzhou_roll_probe VALUES(p_owner,1)
 ON CONFLICT(actor) DO UPDATE SET n=terrace_tap_qa.buzhou_roll_probe.n+1;
 RETURN terrace_chest.award_seeded(p_owner,p_tap,'tap',1::smallint,NULL,0,0,0,0);
END $$;
CREATE FUNCTION terrace_tap_qa.buzhou_force_fail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.buzhou_fail',true)='yes' THEN
  IF NOT EXISTS(SELECT FROM terrace_chest.awards WHERE source_id=NEW.chest_source AND owner_id=NEW.actor_id)
  OR NOT EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE (team_id,actor_id,request_id)=(NEW.team_id,NEW.actor_id,NEW.request_id))
  THEN RAISE EXCEPTION 'FAILPOINT_TOO_EARLY'; END IF;
  RAISE EXCEPTION 'EXPECTED_BUZHOU_ROLLBACK'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER buzhou_force_fail BEFORE INSERT ON terrace_tap_qa.buzhou_receipt FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.buzhou_force_fail();
DO $test$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 req uuid:=gen_random_uuid(); auto_req uuid:=gen_random_uuid(); stale_req uuid:=gen_random_uuid(); raw_req uuid:=gen_random_uuid();
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:01+08'; next_day timestamptz:='2026-12-15 05:01+08';
 close_at timestamptz:='2026-12-21 05:01+08'; r jsonb; saved jsonb; points int;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,x,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) x;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,at1)->>'status'<>'ok'
 OR farm_v2_terrace.law_join_at(t,b,at1)<>'ok' THEN RAISE EXCEPTION 'FIXTURE_SEATS'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/2,'col_no',mod(slot-1,2),'water_edge',slot<=2))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 r:=terrace_tap_qa.perform_buzhou(t,w,a,req,at1);
 IF r->>'status'<>'not_buzhou' THEN RAISE EXCEPTION 'ENTER_EARLY:%',r; END IF;
 -- Begin from a pre-completed team for this transaction test; promotion is not exercised.
 UPDATE farm_v2_terrace.week_runs SET layer=13,effective_progress=735 WHERE team_id=t AND week_key=w;
 UPDATE farm_v2_terrace.obstacles SET damage=capacity WHERE team_id=t AND week_key=w;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,req,at1);
 IF r->>'status'<>'new_board_unfinished' THEN RAISE EXCEPTION 'MISALIGNED_BOARD:%',r; END IF;
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=t AND week_key=w;
 IF terrace_tap_qa.perform_buzhou(t,w,outsider,gen_random_uuid(),at1)->>'status'<>'not_member'
 OR EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=outsider) THEN RAISE EXCEPTION 'OUTSIDER'; END IF;

 BEGIN
  PERFORM set_config('terrace_tap.buzhou_fail','yes',true);
  PERFORM terrace_tap_qa.perform_buzhou(t,w,a,req,at1);
  RAISE EXCEPTION 'FAILPOINT_MISSED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EXPECTED_BUZHOU_ROLLBACK' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE team_id=t AND actor_id=a)
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND marks>0)
 OR EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=a)
 OR EXISTS(SELECT FROM terrace_tap_qa.buzhou_roll_probe WHERE actor=a)
 THEN RAISE EXCEPTION 'PARTIAL_BUZHOU_COMMIT'; END IF;
 saved:=terrace_tap_qa.perform_buzhou(t,w,a,req,at1);
 IF saved->>'status'<>'ok' OR saved->>'damage'<>'0' OR saved->>'team_points'<>'0' OR saved->>'personal_points'<>'0'
 OR (saved->>'marks')::int NOT BETWEEN 1 AND 5 OR saved->'treasure'->>'status'<>'awarded'
 OR saved->'treasure' ? 'reward' OR saved->>'assist_remaining'<>'0'
 THEN RAISE EXCEPTION 'FIRST_HIT:%',saved; END IF;
 IF terrace_tap_qa.perform_buzhou(t,w,a,req,close_at) IS DISTINCT FROM saved
 OR (SELECT n FROM terrace_tap_qa.buzhou_roll_probe WHERE actor=a)<>1 THEN RAISE EXCEPTION 'REPLAY'; END IF;
 -- The scheduler uses the same entry point as manual taps, with its own persisted UUID.
 r:=terrace_tap_qa.perform_buzhou(t,w,a,auto_req,at1);
 IF r->>'status'<>'ok' OR r->>'remaining'<>'1' THEN RAISE EXCEPTION 'SHARED_REMAINING:%',r; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,gen_random_uuid(),at1);
 IF r->>'status'<>'ok' OR r->>'remaining'<>'0' THEN RAISE EXCEPTION 'THIRD:%',r; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,stale_req,at1);
 IF r->>'status'<>'daily_limit' OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>3 THEN RAISE EXCEPTION 'ASSIST_BYPASS:%',r; END IF;
 SELECT sum(marks) INTO points FROM farm_v2_terrace.hit_log WHERE team_id=t AND actor_id=a;
 IF (SELECT marks FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND seat_no=1 AND day_key=w) IS DISTINCT FROM points
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.tian_damage_history WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t)
 OR (SELECT effective_progress FROM farm_v2_terrace.week_runs WHERE team_id=t AND week_key=w)<>735
 OR (SELECT count(*) FROM terrace_tap_qa.buzhou_receipt WHERE team_id=t AND actor_id=a)<>3
 THEN RAISE EXCEPTION 'RANK_OR_FRUIT_LEAK'; END IF;
 r:=farm_v2_terrace.hit_at(t,b,raw_req,13,1,at1);
 IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'RAW_FIXTURE:%',r; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,b,raw_req,at1);
 IF r->>'status'<>'unlinked_hit' OR EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=b)
 THEN RAISE EXCEPTION 'RAW_BACKFILL:%',r; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,stale_req,next_day);
 IF r->>'status'<>'ok' OR r->>'remaining'<>'2' THEN RAISE EXCEPTION 'DAILY_RESET:%',r; END IF;
 IF has_function_privilege('authenticated','terrace_tap_qa.perform_buzhou(uuid,date,uuid,uuid,timestamptz)','EXECUTE')
 OR has_table_privilege('terrace_tap_worker_qa','terrace_chest.awards','SELECT')
 THEN RAISE EXCEPTION 'PERMISSION'; END IF;

 IF terrace_tap_qa.perform_buzhou(t,w,outsider,gen_random_uuid(),next_day)->>'status'<>'not_member' THEN RAISE EXCEPTION 'LATE_OUTSIDER'; END IF;
 IF farm_v2_terrace.law_join_at(t,outsider,next_day)<>'ok' THEN RAISE EXCEPTION 'AUTO_JOIN'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(outsider,next_day);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,outsider,true);
 IF terrace_tap_qa.perform_buzhou(t,w,outsider,gen_random_uuid(),next_day)->>'status'<>'ok' THEN RAISE EXCEPTION 'MANUAL_BEFORE_AUTO'; END IF;
 r:=farm_v2_terrace.auto_hit_run_at(t,outsider,w+1,'[{"layer":13,"slot":1},{"layer":13,"slot":1}]',next_day);
 IF r->>'applied'<>'2' OR r->>'initial_remaining'<>'2' OR r->'hits'->0->'treasure'->>'status' IS DISTINCT FROM 'awarded'
 OR r->'hits'->1->'treasure'->>'status' IS DISTINCT FROM 'awarded'
 THEN RAISE EXCEPTION 'AUTO_NOT_LINKED:%',r; END IF;
 IF farm_v2_terrace.auto_hit_run_at(t,outsider,w+1,'[{"layer":13,"slot":1},{"layer":13,"slot":1}]',next_day) IS DISTINCT FROM r
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=outsider)<>3 THEN RAISE EXCEPTION 'AUTO_REROLLED'; END IF;
 RAISE NOTICE 'PASS genuine Buzhou seat and marks, shared tap limit, no damage score/fruit, loot/mark rollback, no reroll or raw backfill';
END $test$;
ROLLBACK;
