
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $proof$
DECLARE t1 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 d uuid:=gen_random_uuid(); t uuid;
 w date:='2026-12-14'; w2 date:='2026-12-21'; at1 timestamptz:='2026-12-14 09:00+08'; at2 timestamptz:='2026-12-21 08:00+08';
 closes timestamptz:='2026-12-21 05:00+08'; late timestamptz:='2026-12-28 05:21+08';
 run jsonb; again jsonb; first uuid:=gen_random_uuid(); pre_count bigint;
BEGIN
 IF to_regprocedure('terrace_rank_break_qa.close_week(date,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'BREAK_RANK_MISSING'; END IF;
 FOREACH t IN ARRAY ARRAY[t1,t2] LOOP
  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
  SELECT t,w,l.layer,x,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) x;
  PERFORM farm_v2_terrace.seal_layout(t,w);
  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES(t,w,a,at1),(t,w,b,at1),(t,w,c,at1),(t,w,d,at1);
  PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/2,'col_no',mod(slot-1,2),'water_edge',slot<=2))
   FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 END LOOP;
 IF terrace_tap_qa.perform_tap(t1,w,a,first,1,1,'mark',100,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t1,w,a,first,1,1,'mark',100,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t2,w,a,gen_random_uuid(),1,1,'mark',100,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t1,w,b,gen_random_uuid(),1,2,'mark',100,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t2,w,b,gen_random_uuid(),1,2,'mark',100,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t1,w,c,gen_random_uuid(),1,1,'assist',100,0,at1)->>'status'<>'ok'
 OR terrace_spirit_qa.apply(t1,w,c,gen_random_uuid(),1,3,'event',120,0,at1)->>'status'<>'ok'
 OR terrace_tap_qa.perform_tap(t1,w,d,gen_random_uuid(),1,2,'mark',157,314,at1)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'FIXTURE_TAPS'; END IF;
 SELECT count(*) INTO pre_count FROM terrace_chest.awards;
 run:=terrace_rank_break_qa.read_week(w,at1,0,100);
 IF run->>'status'<>'test_live' OR (run->>'total')::int<>3 OR run->>'thresholds'<>'test_only'
 OR (SELECT count(*) FROM jsonb_array_elements(run->'rows') rows WHERE rows->>'place'='1' AND rows->>'score'='200' AND rows->>'tied'='true')<>2
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(run->'rows') rows WHERE (rows->>'player')::uuid=d AND rows->>'place'='3' AND rows->>'score'='20')
 OR terrace_rank_break_qa.close_week(w,closes-interval '1 second')->>'status'<>'not_due'
 OR terrace_rank_break_qa.read_week(w,closes,0,100)->>'status'<>'settlement_pending'
 THEN RAISE EXCEPTION 'LIVE_OR_CUTOFF:%',run; END IF;
 run:=terrace_rank_break_qa.close_week(w,closes);
 IF run->>'status'<>'test_settled' OR run->>'leader' IS NOT NULL OR run->>'awards_enabled'<>'false'
 THEN RAISE EXCEPTION 'CLOSE:%',run; END IF;
 IF terrace_rank_break_qa.close_week(w,late) IS DISTINCT FROM run
 OR terrace_rank_break_qa.close_week(w2,late)->>'status'<>'coverage_missing'
 OR terrace_rank_break_qa.read_week(w,at2,0,1)->>'total'<>'3'
 OR jsonb_array_length(terrace_rank_break_qa.read_week(w,at2,0,1)->'rows')<>1
 OR terrace_rank_break_qa.history(0,25)->>'total'<>'1'
 THEN RAISE EXCEPTION 'HISTORY'; END IF;

 BEGIN
  PERFORM terrace_tap_qa.perform_tap(t1,w,d,gen_random_uuid(),1,4,'mark',100,0,at1);
  RAISE EXCEPTION 'BACKFILL_DID_NOT_BLOCK';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'BREAK_WEEK_FROZEN' THEN RAISE; END IF; END;
 BEGIN
  UPDATE terrace_rank_break_qa.rows SET score=123 WHERE week_key=w;
  RAISE EXCEPTION 'MUTATION_DID_NOT_BLOCK';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'BREAK_SNAPSHOT_IMMUTABLE' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM terrace_chest.awards)<>pre_count
 OR (SELECT count(*) FROM terrace_rank_break_qa.rows WHERE week_key=w)<>3
 OR EXISTS(SELECT FROM terrace_chest.awards WHERE source_kind='rank')
 OR has_function_privilege('authenticated','terrace_rank_break_qa.close_week(date,timestamptz)','EXECUTE')
 OR has_function_privilege('terrace_rank_break_reader_qa','terrace_rank_break_qa.close_week(date,timestamptz)','EXECUTE')
 OR NOT has_function_privilege('terrace_rank_break_reader_qa','terrace_rank_break_qa.read_week(date,timestamptz,int,int)','EXECUTE')
 THEN RAISE EXCEPTION 'REWARDS_OR_PERMISSION'; END IF;
 run:=terrace_rank_break_qa.weekly_report_slice(w,at2);
 IF run->>'status'<>'test_weekly_report' OR run->>'first_place_state'<>'tie_needs_rule'
 OR run->>'top_score'<>'200' OR run->>'awards_enabled'<>'false' OR jsonb_array_length(run->'top')<>3
 OR terrace_rank_break_qa.weekly_report_slice(w2,late)->>'status'<>'settlement_pending'
 THEN RAISE EXCEPTION 'WEEKLY_REPORT:%',run; END IF;
 RAISE NOTICE 'PASS live, personal cross-team totals, capped base damage, shared tie, weekly deadline, freeze/replay, historical pagination and no payout';
END $proof$;
ROLLBACK;
