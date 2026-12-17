-- Disposable native partial vertical proof, NOT production power authority, economy or route.
DO $$ BEGIN
 IF current_database()<>'template1' OR inet_server_addr() IS NOT NULL
 OR current_setting('farm_v2.local_exact_base_fixture',true) IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'LOCAL_FIXTURE_ONLY'; END IF;
END $$;
CREATE SCHEMA terrace_sealed_strike_fixture;
REVOKE ALL ON SCHEMA terrace_sealed_strike_fixture FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TABLE terrace_sealed_strike_fixture.draws(actor uuid PRIMARY KEY,extra_halves integer NOT NULL CHECK(extra_halves BETWEEN 0 AND 212),
 wave_basis_points integer NOT NULL CHECK(wave_basis_points BETWEEN 8000 AND 12000),
 mark_result int NOT NULL CHECK(mark_result BETWEEN 1 AND 5));
REVOKE ALL ON terrace_sealed_strike_fixture.draws FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE FUNCTION terrace_sealed_strike_fixture.strike(a uuid,k text,t uuid,w date,s smallint,is_auto boolean,fail_after_receipt boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE lock_result jsonb; params jsonb; atime timestamptz; base int; hit int; before_hp int; score int;
 marks int; r jsonb; target_slot smallint; is_mark boolean; stamp_left int; assist_left int;
BEGIN
 lock_result:=farm_v2_terrace.begin_clock_safe_tap_v1(a,k,t,w,1::smallint,s,is_auto);
 IF lock_result->>'status'='replay' THEN RETURN lock_result->'receipt'; END IF;
 IF lock_result->>'status'<>'ok' THEN RETURN lock_result; END IF;
 atime:=(lock_result->>'authorityAt')::timestamptz; params:=lock_result->'receiptParameters';
 target_slot:=(lock_result->>'slot')::smallint;
 is_mark:=lock_result->>'kind'='mark';
 SELECT 30+(extra_halves*wave_basis_points+10000)/20000,CASE WHEN is_mark THEN mark_result ELSE 0 END
 INTO STRICT base,marks FROM terrace_sealed_strike_fixture.draws WHERE actor=a FOR SHARE;
 before_hp:=(lock_result->>'barrier')::int; hit:=least(before_hp,base);
 INSERT INTO farm_v2_terrace.live_seat_day_v1(week,team_id,seat_no,day,mark_taps,assist_taps)
 VALUES(w,t,(lock_result->>'seatNo')::smallint,(lock_result->>'day')::date,is_mark::int,(NOT is_mark)::int)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE SET
  mark_taps=live_seat_day_v1.mark_taps+excluded.mark_taps,assist_taps=live_seat_day_v1.assist_taps+excluded.assist_taps
 RETURNING 3-mark_taps,greatest(0,(lock_result->>'assistLimit')::int-assist_taps) INTO stamp_left,assist_left;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=barrier-hit
 WHERE week=w AND team_id=t AND layer_no=1 AND slot=target_slot AND barrier=before_hp;
 IF NOT FOUND THEN RAISE EXCEPTION 'FIXTURE_TILE_CHANGED'; END IF;
 score:=farm_v2_terrace.reserve_personal_score_v1(a,k,t,w,1::smallint,atime,lock_result->>'kind',base,before_hp);
 IF is_mark THEN
  INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 VALUES(w,t,a,marks,score)
  ON CONFLICT(week,team_id,actor_id) DO UPDATE SET marks=live_actor_team_scores_v1.marks+excluded.marks,
  effective_base_breaks=live_actor_team_scores_v1.effective_base_breaks+excluded.effective_base_breaks;
 END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 VALUES(w,t,hit)
 ON CONFLICT(week,team_id) DO UPDATE SET harmony=live_team_scores_v1.harmony+excluded.harmony;
 r:=farm_v2_terrace.complete_mutation_receipt_v1(a,k,t,w,1,'tap',params,
  jsonb_build_object('status','ok','slot',target_slot,'kind',CASE WHEN is_auto THEN 'auto' ELSE lock_result->>'kind' END,
  'damage',hit,'barrier_left',before_hp-hit,'cleared',before_hp=hit,'marks',marks,'event',NULL,
  'quota',jsonb_build_object('stamp_remaining',stamp_left,'assist_remaining',assist_left,'remaining',stamp_left+assist_left)));
 IF fail_after_receipt THEN RAISE EXCEPTION 'FIXTURE_ROUTE_AFTER_RECEIPT'; END IF;
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION terrace_sealed_strike_fixture.strike(uuid,text,uuid,date,smallint,boolean,boolean)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
