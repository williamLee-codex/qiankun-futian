\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
DO $team$
DECLARE
 w constant date:='2026-12-14';
 a constant uuid:='d3000000-0000-4000-8000-000000000001';
 b constant uuid:='d3000000-0000-4000-8000-000000000002';
 player constant uuid:='d3000000-0000-4000-8000-000000000010';
 clock_at constant timestamptz:='2026-12-17 20:00+08';
 admission jsonb;
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,a),(w,b);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,a,1,player,1,'2026-12-14 08:00+08');
 IF farm_v2_terrace.seed_sealed_team_grid_v1(w,a)<>'seeded' THEN RAISE EXCEPTION 'TEAM_NOT_SEEDED'; END IF;
 admission:=farm_v2_terrace.lock_private_tap_v1(player,a,w,1::smallint,NULL,true,clock_at);
 IF admission->>'slot' IS DISTINCT FROM '1' OR admission->>'barrier' IS DISTINCT FROM '250'
 THEN RAISE EXCEPTION 'AUTO_PICKER_DID_NOT_USE_SEALED_LAYOUT'; END IF;
 admission:=farm_v2_terrace.lock_private_tap_v1(player,a,w,1::smallint,8::smallint,false,clock_at);
 IF admission->>'status' IS DISTINCT FROM 'slot_not_strikeable'
 THEN RAISE EXCEPTION 'INTERIOR_STRIKE_ALLOWED'; END IF;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id,layer_no,slot)=(w,a,1,0);
 admission:=farm_v2_terrace.lock_private_tap_v1(player,a,w,1::smallint,8::smallint,false,clock_at);
 IF admission->>'status' IS DISTINCT FROM 'slot_not_strikeable'
 THEN RAISE EXCEPTION 'DIAGONAL_STRIKE_ALLOWED'; END IF;
 admission:=farm_v2_terrace.lock_private_tap_v1(player,a,w,1::smallint,7::smallint,false,clock_at);
 IF admission->>'status' IS DISTINCT FROM 'ok'
 OR farm_v2_terrace.seed_sealed_team_grid_v1(w,a)<>'unchanged'
 OR (SELECT barrier FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no,slot)=(w,a,1,0))<>0
 THEN RAISE EXCEPTION 'LATERAL_STRIKE_OR_GRID_REPLAY_INCORRECT'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,b);
  RAISE EXCEPTION 'FORCED_QA_ROLLBACK';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORCED_QA_ROLLBACK' THEN RAISE; END IF;
 END;
 IF EXISTS (SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE week=w AND team_id=b)
 THEN RAISE EXCEPTION 'TEAM_SEED_ROLLBACK_LEAK'; END IF;
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,b,1);
 BEGIN
  PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,b);
  RAISE EXCEPTION 'PARTIAL_GRID_WAS_OVERWRITTEN';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEED_EXISTING_LAYOUT_INCOMPLETE' THEN RAISE; END IF;
 END;
 IF has_function_privilege('farm_v2_runtime','farm_v2_terrace.seed_sealed_team_grid_v1(date,uuid)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.seed_sealed_team_grid_v1(date,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'TEAM_SEED_ACL_TOO_BROAD'; END IF;
END $team$;
\echo TERRACE_SEALED_TEAM_GRID_NATIVE_PG16_PASS
