-- Owner-only fixture in NEW disposable PostgreSQL16. Never install as a migration.
DO $guard$
BEGIN
 IF current_database()<>'farm_terrace_atomic_fixture' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR session_user<>'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'TERRACE_ATOMIC_FIXTURE_DISPOSABLE_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_atomic_fixture;
REVOKE ALL ON SCHEMA terrace_atomic_fixture FROM PUBLIC;
INSERT INTO farm_v2_terrace.weeks_v1 VALUES ('2026-12-14');
INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES
 ('2026-12-14','20000000-0000-4000-8000-000000000001'),('2026-12-14','20000000-0000-4000-8000-000000000002');
INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,is_selected)
 VALUES ('2026-12-14','20000000-0000-4000-8000-000000000001',1,'10000000-0000-4000-8000-000000000001',1,'2026-12-14 08:00+08',true),
        ('2026-12-14','20000000-0000-4000-8000-000000000002',1,NULL,NULL,NULL,false);
INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no)
 VALUES('2026-12-14','20000000-0000-4000-8000-000000000001',1);
INSERT INTO farm_v2_terrace.live_tiles_v1
 SELECT '2026-12-14','20000000-0000-4000-8000-000000000001',1,16,i,'soil',CASE WHEN i=0 THEN 3 ELSE 1 END
 FROM generate_series(0,15) i;
INSERT INTO farm_v2_terrace.live_tile_geometry_v1
 SELECT '2026-12-14','20000000-0000-4000-8000-000000000001',1,i,i/4,i%4,i IN (0,1)
 FROM generate_series(0,15) i;

CREATE FUNCTION terrace_atomic_fixture.tap(p_actor uuid,p_key text,p_team uuid,p_week date,p_slot smallint,p_fail boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $body$
DECLARE
 p jsonb:=jsonb_build_object('slot',p_slot);
 receipt jsonb;
 locked jsonb;
 remaining smallint;
 score integer;
BEGIN
 receipt:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,1,'tap',p);
 IF receipt IS NOT NULL THEN RETURN receipt; END IF;
 locked:=farm_v2_terrace.lock_private_tap_v1(p_actor,p_team,p_week,1::smallint,p_slot,false,'2026-12-14 09:00+08');
 IF locked->>'status'<>'ok' THEN RETURN locked; END IF;
 -- Synthetic test-only debit and one point of damage (not product rules).
 IF locked->>'kind'<>'mark' THEN RAISE EXCEPTION 'FIXTURE_EXPECTED_MARK'; END IF;
 INSERT INTO farm_v2_terrace.live_seat_day_v1(week,team_id,seat_no,day,mark_taps)
 VALUES(p_week,p_team,(locked->>'seatNo')::smallint,(locked->>'day')::date,1)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE SET mark_taps=live_seat_day_v1.mark_taps+1;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=barrier-1
 WHERE week=p_week AND team_id=p_team AND layer_no=1 AND slot=p_slot
 RETURNING barrier INTO STRICT remaining;
 score:=farm_v2_terrace.reserve_personal_score_v1(p_actor,p_key,p_team,p_week,1::smallint,'2026-12-14 09:00+08','mark',1,(locked->>'barrier')::int);
 IF score IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FIXTURE_EXPECTED_SCORE'; END IF;
 receipt:=farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,1,'tap',p,
  jsonb_build_object('status','ok','before',(locked->>'barrier')::int,'remaining',remaining,'slot',p_slot));
 IF p_fail THEN RAISE EXCEPTION 'FIXTURE_FAILED_AFTER_RECEIPT'; END IF;
 RETURN receipt;
END $body$;
REVOKE ALL ON FUNCTION terrace_atomic_fixture.tap(uuid,text,uuid,date,smallint,boolean) FROM PUBLIC;