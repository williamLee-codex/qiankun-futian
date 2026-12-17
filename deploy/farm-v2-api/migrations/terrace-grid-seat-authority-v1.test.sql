BEGIN;
DO $test$
DECLARE
 a uuid := '10000000-0000-4000-8000-000000000001';
 b uuid := '10000000-0000-4000-8000-000000000002';
 t1 uuid := '20000000-0000-4000-8000-000000000001';
 t2 uuid := '20000000-0000-4000-8000-000000000002';
 w date := date '2026-12-14';
 n timestamptz := '2026-12-14 09:00:00+08';
 payload jsonb;
BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_database() <> 'farm_terrace_seats_disposable'
 THEN RAISE EXCEPTION 'TERRACE_GRID_SEAT_TEST_DISPOSABLE_ONLY'; END IF;
 SELECT jsonb_build_object('slots',jsonb_agg(jsonb_build_object('slot',i)))
 INTO payload FROM generate_series(0,15) i;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t1),(w,t2);
 INSERT INTO farm_v2_terrace.grid_read_model_v1
  (actor_id,team_id,week,layer,is_selected,actor_is_current_member,snapshot)
 VALUES(a,t2,w,1,true,true,payload),(b,t1,w,1,true,true,payload),(a,t1,w-7,1,true,true,payload);
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n)='{"status":"not_member"}';
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,'2026-12-14 05:00:00+08')='{"status":"weekly_closed"}';
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t1,40,a,1,n),(w,t2,20,a,2,n+interval '1 min');
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n)='{"status":"not_published"}';
 INSERT INTO farm_v2_terrace.grid_read_model_v1
  (actor_id,team_id,week,layer,is_selected,actor_is_current_member,snapshot)
 VALUES(a,t1,w,1,false,false,payload);
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n)->>'teamId'=t1::text;
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(b,n)='{"status":"not_member"}';
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n+interval '1 min')='{"status":"team_selection_required"}';
 UPDATE farm_v2_terrace.team_seats_v1 SET is_selected=true WHERE week=w AND team_id=t1 AND seat_no=40;
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n+interval '1 min')->>'teamId'=t1::text;
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL,occupant_team_lane=NULL,seated_at=NULL,is_selected=false
 WHERE week=w AND team_id=t1 AND seat_no=40;
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n)='{"status":"not_member"}';
 ASSERT farm_v2_terrace.read_grid_from_seat_at_v1(a,n+interval '1 min')->>'teamId'=t2::text;
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_grid_from_seat_at_v1(uuid,timestamptz)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE');
END $test$;
SET LOCAL ROLE farm_v2_runtime;
DO $test$
BEGIN
 ASSERT farm_v2_terrace.read_grid_v1(NULL) IN ('{"status":"not_member"}'::jsonb,'{"status":"weekly_closed"}'::jsonb);
END $test$;
ROLLBACK;
SELECT 'TERRACE_GRID_SEAT_AUTHORITY_V1_NATIVE_PASS' AS result;