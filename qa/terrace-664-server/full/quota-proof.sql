\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $missing$
BEGIN IF to_regprocedure('terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,integer,integer,text,integer,integer,timestamp with time zone)') IS NULL
  THEN RAISE EXCEPTION 'ORDINARY_SEAT_ENTRY_MISSING'; END IF; END $missing$;
CREATE FUNCTION terrace_tap_qa.force_seat_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.fail_ordinary_seat',true)='yes'
 THEN RAISE EXCEPTION 'EXPECTED_QUOTA_ROLLBACK'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER force_seat_rollback BEFORE INSERT ON terrace_tap_qa.ordinary_seat_receipt FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.force_seat_rollback();
DO $proof$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); failed uuid:=gen_random_uuid();
 w date:='2026-12-21'; at1 timestamptz:='2026-12-21 08:05+08'; at2 timestamptz:='2026-12-22 05:05+08';
 r jsonb; before_chests bigint; i int;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
  SELECT t,w,l.layer,x,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) x;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok'
 OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,at1)->>'status'<>'ok'
 OR farm_v2_terrace.law_join_at(t,b,at1)<>'ok' THEN RAISE EXCEPTION 'QUOTA_FIXTURE_JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
  FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,req,1,1,'manual',120,0,at1);
 IF r->>'status'<>'mode_unavailable' THEN RAISE EXCEPTION 'UNDECLARED_BOARD:%',r; END IF;
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'BOARD_ARM'; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,NULL,'auto',120,0,at1);
 IF r->>'status'<>'not_entitled' THEN RAISE EXCEPTION 'AUTO_ENTITLEMENT:%',r; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,at1);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,7,'manual',120,0,at1);
 IF r->>'status'<>'not_adjacent' OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t) THEN RAISE EXCEPTION 'ILLEGAL_HIT_CONSUMED:%',r; END IF;
 SELECT count(*) INTO before_chests FROM terrace_chest.awards WHERE owner_id=a;
 BEGIN
  PERFORM set_config('terrace_tap.fail_ordinary_seat','yes',true);
  PERFORM terrace_tap_qa.perform_ordinary_seat(t,w,a,failed,1,1,'manual',120,0,at1);
  RAISE EXCEPTION 'ROLLBACK_NOT_INVOKED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EXPECTED_QUOTA_ROLLBACK' THEN RAISE; END IF; END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1 AND slot=1)<>120
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t)
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>before_chests
 THEN RAISE EXCEPTION 'PARTIAL_QUOTA_TRANSACTION'; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,req,1,1,'manual',120,0,at1);
 IF r->>'kind'<>'mark' OR r->>'stamp_remaining'<>'2' OR r->>'assist_remaining'<>'3'
 OR r->>'personal_points'<>'120' OR r->'treasure'->>'status'<>'awarded'
 OR terrace_tap_qa.perform_ordinary_seat(t,w,a,req,1,1,'manual',150,0,at1) IS DISTINCT FROM r
 THEN RAISE EXCEPTION 'FIRST:%',r; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,NULL,'auto',120,0,at1);
 IF r->>'kind'<>'mark' OR r->>'slot'<>'2' OR r->>'stamp_remaining'<>'1' THEN RAISE EXCEPTION 'AUTO:%',r; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,3,'manual',120,0,at1);
 IF r->>'kind'<>'mark' OR r->>'stamp_remaining'<>'0' THEN RAISE EXCEPTION 'THIRD:%',r; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,NULL,'auto',120,0,at1);
 IF r->>'status'<>'daily_limit' THEN RAISE EXCEPTION 'AUTO_ASSIST_BYPASS:%',r; END IF;
 FOR i IN 4..6 LOOP
  r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,i,'manual',120,0,at1);
  IF r->>'kind'<>'assist' OR r->>'marks'<>'0' OR r->>'personal_points'<>'0'
    OR (r->>'assist_remaining')::int<>6-i OR r->'treasure'->>'status'<>'awarded'
  THEN RAISE EXCEPTION 'ASSIST:%:%',i,r; END IF;
 END LOOP;
 IF terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,7,'manual',120,0,at1)->>'status'<>'daily_limit'
 OR (SELECT count(*) FROM terrace_tap_qa.ordinary_seat_receipt WHERE team_id=t AND actor_id=a)<>6
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>6
 THEN RAISE EXCEPTION 'CAP_OR_DROP'; END IF;
 IF farm_v2_terrace.law_swap_at(t,1,7,a,b,at1)->>'status'<>'ok' THEN RAISE EXCEPTION 'EXCHANGE'; END IF;
 IF terrace_tap_qa.perform_ordinary_seat(t,w,b,gen_random_uuid(),1,7,'manual',120,0,at1)->>'status'<>'daily_limit'
 THEN RAISE EXCEPTION 'SEAT_RESET'; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,7,'manual',120,0,at1);
 IF r->>'kind'<>'mark' OR (r->>'marks')::int<1 OR r->>'personal_points'<>'0'
 THEN RAISE EXCEPTION 'PLAYER_RANK_RESET:%',r; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,b,gen_random_uuid(),1,8,'manual',120,0,at2);
 IF r->>'kind'<>'mark' OR r->>'stamp_remaining'<>'2' OR r->>'assist_remaining'<>'3'
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.law_mark_close WHERE team_id=t AND week_key=w AND seat_no=1 AND day_key=w AND beneficiary=b)
 OR has_function_privilege('terrace_tap_worker_qa','terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 OR has_function_privilege('authenticated','terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'RESET_OR_PERMISSION:%',r; END IF;
 RAISE NOTICE 'PASS ordinary 3 stamp + seat assist, automatic shared capacity, rejected targets, one loot/seat transaction, rerun, Taiwan 05 reset, ownership and ranks';
END $proof$;
ROLLBACK;
