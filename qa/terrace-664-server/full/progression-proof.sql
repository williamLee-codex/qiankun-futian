\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $missing$
BEGIN IF to_regprocedure('terrace_tap_qa.arm_progress_bridge(uuid,date)') IS NULL
 THEN RAISE EXCEPTION 'SPIRIT_PROGRESSION_MISSING'; END IF; END $missing$;
CREATE FUNCTION terrace_tap_qa.force_layer_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.layer=12 AND current_setting('terrace_tap.fail_progression',true)='yes'
 THEN RAISE EXCEPTION 'EXPECTED_LAYER_FRUIT_ROLLBACK'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER z_force_layer_rollback BEFORE INSERT ON farm_v2_terrace.base_fruit_grants FOR EACH ROW
 EXECUTE FUNCTION terrace_tap_qa.force_layer_rollback();
DO $proof$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 fail_id uuid:=gen_random_uuid(); stone uuid:=gen_random_uuid(); w date:='2026-12-28'; at1 timestamptz:='2026-12-28 08:02+08';
 r jsonb; actual record; row_data record; v_z bigint; v_b bigint; v_c bigint; v_chests bigint;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_join_at(t,b,at1)<>'ok' THEN RAISE EXCEPTION 'JOIN'; END IF;
 -- Synthetic returner already eligible only above its historical fruit floor.
 UPDATE farm_v2_terrace.members SET law_fruit_floor=11 WHERE team_id=t AND week_key=w AND actor_id=b;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/4,'col_no',mod(slot-1,4),'water_edge',slot<=4))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready'
 THEN RAISE EXCEPTION 'ARM'; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,stone,at1);
 IF r->>'status'<>'not_buzhou' THEN RAISE EXCEPTION 'EARLY_STONE:%',r; END IF;
 r:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,1,'event',100,0,at1);
 IF r->>'hp'<>'20' OR r->>'water_gate_open'<>'false' OR r->>'next_layer'<>'1'
 OR (SELECT damage FROM farm_v2_terrace.obstacles WHERE (team_id,week_key,layer,slot)=(t,w,1,1))<>0
 THEN RAISE EXCEPTION 'PARTIAL_ALREADY_WATER:%',r; END IF;
 -- Use isolated cross-tile effects to reach the last slot without manipulating old progression state.
 FOR row_data IN SELECT layer,slot FROM terrace_spirit_qa.tile WHERE (team_id,week_key)=(t,w)
   AND (layer,slot)<>(12,110) ORDER BY layer,slot LOOP
  r:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),row_data.layer,row_data.slot,'event',120,0,at1);
  IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'PROGRESS:%:%',row_data,r; END IF;
 END LOOP;
 SELECT layer,effective_progress INTO actual FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(t,w);
 IF (actual.layer,actual.effective_progress) IS DISTINCT FROM (12,734)
 OR (SELECT count(*) FROM farm_v2_terrace.layer_clears WHERE team_id=t AND week_key=w)<>11
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND (layer=12 OR actor_id=b))
 OR terrace_tap_qa.perform_buzhou(t,w,a,stone,at1)->>'status'<>'not_buzhou'
 THEN RAISE EXCEPTION 'PRE_FINAL:%',actual; END IF;
 SELECT count(*) INTO v_chests FROM terrace_chest.awards WHERE owner_id=a;
 BEGIN
  PERFORM set_config('terrace_tap.fail_progression','yes',true);
  PERFORM terrace_tap_qa.perform_ordinary_seat(t,w,a,fail_id,12,110,'manual',120,0,at1);
  RAISE EXCEPTION 'BAD_FAILPOINT';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EXPECTED_LAYER_FRUIT_ROLLBACK' THEN RAISE; END IF; END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(t,w,12,110))<>120
 OR (SELECT layer FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(t,w))<>12
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.layer_clears WHERE team_id=t AND week_key=w AND layer=12)
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>v_chests
 THEN RAISE EXCEPTION 'PARTIAL_FINAL_TRANSACTION'; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,req,12,110,'manual',120,0,at1);
 IF r->>'status'<>'ok' OR r->>'layer_cleared'<>'true' OR r->>'water_gate_open'<>'true'
 OR r->>'buzhou_open'<>'true' OR r->>'next_layer'<>'13'
 OR terrace_tap_qa.perform_ordinary_seat(t,w,a,req,12,110,'manual',157,0,at1) IS DISTINCT FROM r
 THEN RAISE EXCEPTION 'FINAL:%',r; END IF;
 SELECT sum(zhu),sum(bodhi),sum(creation) INTO v_z,v_b,v_c FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND actor_id=a;
 IF (v_z,v_b,v_c) IS DISTINCT FROM (60,30,10)
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND actor_id=b)<>1
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND actor_id=b AND layer=12 AND zhu=14 AND bodhi=2 AND creation=2)
 OR (SELECT count(*) FROM farm_v2_terrace.layer_clears WHERE team_id=t AND week_key=w)<>12
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>v_chests+1
 THEN RAISE EXCEPTION 'FRUIT_QTY_OR_DUPLICATE:%/%/%',v_z,v_b,v_c; END IF;
 r:=terrace_tap_qa.perform_buzhou(t,w,a,stone,at1);
 IF r->>'status'<>'ok' OR r->>'team_points'<>'0' OR r->>'personal_points'<>'0' OR r->>'stamp_remaining'<>'1'
 OR r->'treasure'->>'status'<>'awarded'
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w)<>13
 THEN RAISE EXCEPTION 'BUZHOU_NOT_READY_OR_FRUIT_DUPLICATE:%',r; END IF;
 RAISE NOTICE 'PASS 12 native layer transactions, last tile opens water and Buzhou; exact fruit and eligibility; late failure rollback; no duplicate; Buzhou consumes same seat.';
END $proof$;
ROLLBACK;
