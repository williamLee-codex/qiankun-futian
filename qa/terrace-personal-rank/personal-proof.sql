\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE w date:='2027-07-05'; before_at timestamptz:='2027-07-05 08:30+08'; cut timestamptz:='2027-07-12 05:00+08';
 player uuid:=gen_random_uuid(); otherp uuid:=gen_random_uuid();
 team_a uuid:='03140000-0000-4000-8000-000000000001'; team_b uuid:='03140000-0000-4000-8000-000000000002';
 team_c uuid:='03140000-0000-4000-8000-000000000003'; t uuid; z jsonb; retry jsonb; hit_key uuid:=gen_random_uuid();
 v_mark_team uuid; v_break_team uuid;
BEGIN
 INSERT INTO auth.users VALUES(player),(otherp);
 INSERT INTO core.users VALUES(gen_random_uuid(),player),(gen_random_uuid(),otherp);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT x::text,before_at,'{}','{}','{}','{"owned":[]}','{}' FROM unnest(ARRAY[player,otherp]) x;
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT x::text,i,'EMPTY',i=1 FROM unnest(ARRAY[player,otherp]) x CROSS JOIN generate_series(1,6) i;

 FOREACH t IN ARRAY ARRAY[team_a,team_b,team_c] LOOP
  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
  PERFORM terrace_spirit_qa.register_664(t,w);
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
  SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
  FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
  PERFORM terrace_spirit_qa.seal_import_664(t,w,terrace_tap_qa.grid_from_desktop_candidate(t,w));
  PERFORM farm_v2_terrace.law_join_at(t,player,before_at);
  IF t=team_a THEN PERFORM farm_v2_terrace.law_join_at(t,otherp,before_at); END IF;
  IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'PERSONAL_FIXTURE_ARM'; END IF;
 END LOOP;

 -- Same player: B has two ordinary taps and later a stone tap; A only mark credit;
 -- C is weaker on both; one team can win marks while another wins damage.
 z:=terrace_tap_qa.perform_authoritative_power(team_b,w,player,gen_random_uuid(),1,1,'manual',before_at);
 IF z->>'status'<>'ok' THEN RAISE EXCEPTION 'PERSONAL_B_TAP:%',z; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(team_b,w,player,gen_random_uuid(),1,2,'manual',before_at+interval '1 minute');
 IF z->>'status'<>'ok' THEN RAISE EXCEPTION 'PERSONAL_B_TAP2:%',z; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(team_c,w,player,gen_random_uuid(),1,1,'manual',before_at);
 IF z->>'status'<>'ok' THEN RAISE EXCEPTION 'PERSONAL_C_TAP:%',z; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(team_a,w,otherp,gen_random_uuid(),1,1,'manual',before_at);
 IF z->>'status'<>'ok' THEN RAISE EXCEPTION 'PERSONAL_A_OTHER:%',z; END IF;
 -- Synthetic advance for stone; 664 phase transition already verified by the previous full lifecycle proof.
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=team_b AND week_key=w;
 UPDATE farm_v2_terrace.week_runs SET layer=13,effective_progress=735 WHERE team_id=team_b AND week_key=w;
 z:=terrace_tap_qa.perform_buzhou(team_b,w,player,hit_key,before_at+interval '3 minutes');
 IF z->>'status' IS DISTINCT FROM 'ok' OR (z->>'personal_points')::int NOT BETWEEN 30 AND 31
 OR z->>'team_points' IS DISTINCT FROM '0' OR z->>'damage' IS DISTINCT FROM '0'
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=team_b AND week_key=w)
 OR terrace_tap_qa.perform_buzhou(team_b,w,player,hit_key,before_at+interval '3 minutes') IS DISTINCT FROM z
 THEN RAISE EXCEPTION 'PERSONAL_STONE_NEEDED:%',z; END IF;
 z:=terrace_tap_qa.perform_buzhou(team_b,w,player,gen_random_uuid(),before_at+interval '4 minutes');
 IF z->>'status' IS DISTINCT FROM 'daily_limit' THEN RAISE EXCEPTION 'PERSONAL_STONE_EXTRA_QUOTA:%',z; END IF;
 -- Real native daily settlement consumes the fixture's capped seat mark ledger.
 INSERT INTO farm_v2_terrace.law_seat_day(team_id,week_key,seat_no,day_key,stamp_hits,assist_hits,marks,attained_at)
 SELECT team_id,week_key,seat_no,w+i,3,0,15,before_at+i*interval '1 day' FROM farm_v2_terrace.law_seats CROSS JOIN generate_series(1,2) i
 WHERE team_id=team_a AND week_key=w AND occupant=player;

 IF terrace_personal_v2_qa.close_week(w,cut-interval '1 millisecond')->>'status'<>'not_due'
 OR terrace_personal_v2_qa.close_week(w,cut)->>'status'<>'marks_not_closed' THEN RAISE EXCEPTION 'PERSONAL_CLOSE_CUTOFF'; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(team_a,w,otherp,gen_random_uuid(),1,2,'manual',cut-interval '1 millisecond');
 IF z->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'PERSONAL_FINAL_HIT:%',z; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(team_a,w,otherp,gen_random_uuid(),1,3,'manual',cut);
 IF z->>'status' IS DISTINCT FROM 'weekly_closed' THEN RAISE EXCEPTION 'PERSONAL_EXACT_CUTOFF_HIT:%',z; END IF;
 FOREACH t IN ARRAY ARRAY[team_a,team_b,team_c] LOOP
  IF farm_v2_terrace.law_settle_team_at(t,w,cut)->>'status'<>'ok' THEN RAISE EXCEPTION 'PERSONAL_MARKS_CLOSE'; END IF;
 END LOOP;
 z:=terrace_personal_v2_qa.close_week(w,cut+interval '2 min');
 IF z->>'status' IS DISTINCT FROM 'test_settled' OR z->>'awards_enabled' IS DISTINCT FROM 'false'
 OR terrace_personal_v2_qa.close_week(w,cut+interval '3 min') IS DISTINCT FROM z THEN RAISE EXCEPTION 'PERSONAL_IDEMPOTENT:%',z; END IF;
 SELECT team_id INTO STRICT v_mark_team FROM terrace_personal_v2_qa.ranks WHERE board='marks' AND week_key=w AND player_id=player;
 SELECT team_id INTO STRICT v_break_team FROM terrace_personal_v2_qa.ranks WHERE board='breaks' AND week_key=w AND player_id=player;
 IF v_mark_team<>team_a OR v_break_team<>team_b THEN RAISE EXCEPTION 'PERSONAL_NOT_INDEPENDENT:%/%',v_mark_team,v_break_team; END IF;
 IF (SELECT count(*) FROM terrace_personal_v2_qa.team_totals WHERE board='marks' AND week_key=w AND player_id=player)<>3
 OR (SELECT count(*) FROM terrace_personal_v2_qa.team_totals WHERE board='breaks' AND week_key=w AND player_id=player)<>2
 OR (SELECT scored_hits FROM terrace_personal_v2_qa.ranks WHERE board='breaks' AND week_key=w AND player_id=player)<>3
 OR (SELECT score FROM terrace_personal_v2_qa.ranks WHERE board='breaks' AND week_key=w AND player_id=player) NOT BETWEEN 90 AND 93
 OR (SELECT scored_hits FROM terrace_personal_v2_qa.ranks WHERE board='breaks' AND week_key=w AND player_id=otherp)<>2
 OR (SELECT attained_at FROM terrace_personal_v2_qa.ranks WHERE board='breaks' AND week_key=w AND player_id=otherp)<>cut-interval '1 millisecond'
 OR EXISTS(SELECT FROM terrace_personal_v2_qa.ranks WHERE week_key=w GROUP BY player_id,board HAVING count(*)>1)
 THEN RAISE EXCEPTION 'PERSONAL_RAW_OR_CAP'; END IF;
 BEGIN
  UPDATE terrace_personal_v2_qa.ranks SET score=score+1 WHERE week_key=w;
  RAISE EXCEPTION 'PERSONAL_MUTABLE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'PERSONAL_664_SNAPSHOT_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM terrace_personal_v2_qa.open_write(w);
  RAISE EXCEPTION 'PERSONAL_WRITE_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'PERSONAL_664_WEEK_FROZEN' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','terrace_personal_v2_qa.close_week(date,timestamptz)','EXECUTE')
 OR has_function_privilege('authenticated','terrace_personal_v2_qa.consume_stone_seat(uuid,uuid,uuid,int,int,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'PERSONAL_PRIVATE_SCOPE'; END IF;
 RAISE NOTICE 'PASS: separate winning teams, raw scores kept, 05:00 and marks guard, stone counts damage/marks on the original 3 taps, immutable dual-board settlement without payout';
END $proof$;
ROLLBACK;
