BEGIN;
DO $test$
DECLARE
 a uuid := '10000000-0000-4000-8000-000000000001';
 b uuid := '10000000-0000-4000-8000-000000000002';
 t1 uuid := '20000000-0000-4000-8000-000000000001';
 t2 uuid := '20000000-0000-4000-8000-000000000002';
 t3 uuid := '20000000-0000-4000-8000-000000000003';
 t4 uuid := '20000000-0000-4000-8000-000000000004';
 w date := date '2026-12-14';
 now_open timestamptz := '2026-12-14 08:00:01+08';
BEGIN
 IF current_database()<>'farm_terrace_seats_disposable' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'TERRACE_SEATS_DISPOSABLE_ONLY'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t1),(w,t2),(w,t3),(w,t4);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no) SELECT w,t1,i FROM generate_series(1,50) i;
 ASSERT (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 WHERE seat_state='vacant')=50;
 BEGIN
  INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no) VALUES(w,t1,51);
  RAISE EXCEPTION 'EXPECTED_SEAT_CAP';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Role slots are capacity tokens, not the physical seat numbers.
 UPDATE farm_v2_terrace.team_seats_v1
 SET occupant_id=a,occupant_team_lane=1,seated_at=now_open,role='captain',role_ordinal=1
 WHERE week=w AND team_id=t1 AND seat_no=50;
 BEGIN
  UPDATE farm_v2_terrace.team_seats_v1
  SET occupant_id=b,occupant_team_lane=1,seated_at=now_open,role='captain',role_ordinal=1
  WHERE week=w AND team_id=t1 AND seat_no=49;
  RAISE EXCEPTION 'EXPECTED_ROLE_CAP';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 UPDATE farm_v2_terrace.team_seats_v1 s
 SET occupant_id=('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
   occupant_team_lane=1,seated_at=now_open,
   role=(CASE WHEN i<=2 THEN 'vice_captain' ELSE 'supervisor' END)::farm_v2_terrace.seat_role_v1,
   role_ordinal=CASE WHEN i<=2 THEN i ELSE i-2 END
 FROM generate_series(1,5) i WHERE s.week=w AND s.team_id=t1 AND s.seat_no=i+30;
 ASSERT (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 WHERE week=w AND team_id=t1 AND role='vice_captain')=2;
 ASSERT (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 WHERE week=w AND team_id=t1 AND role='supervisor')=3;
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t2,20,a,2,now_open+interval '1 min'),(w,t3,10,a,3,now_open+interval '2 min');
 BEGIN
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
   VALUES(w,t4,10,a,1,now_open);
  RAISE EXCEPTION 'EXPECTED_FOURTH_TEAM_REJECTION';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 ASSERT (SELECT team_id FROM farm_v2_terrace.first_team_seat_v1(a,now_open))=t1;
 ASSERT NOT EXISTS (SELECT FROM farm_v2_terrace.first_team_seat_v1(a,now_open+interval '3 min')), 'TERRACE_MULTI_TEAM_SELECTION_REQUIRED';
 UPDATE farm_v2_terrace.team_seats_v1 SET is_selected=true WHERE week=w AND team_id=t3 AND seat_no=10;
 ASSERT (SELECT team_id FROM farm_v2_terrace.first_team_seat_v1(a,now_open+interval '3 min'))=t3;
 ASSERT NOT EXISTS (SELECT FROM farm_v2_terrace.first_team_seat_v1(a,now_open+interval '1 min')), 'TERRACE_FUTURE_SELECTION_NOT_VALID';
 ASSERT NOT EXISTS (SELECT FROM farm_v2_terrace.first_team_seat_v1(a,'2026-12-14 07:59:59+08'));
 ASSERT NOT EXISTS (SELECT FROM farm_v2_terrace.first_team_seat_v1(b,now_open));
 BEGIN
  UPDATE farm_v2_terrace.team_seats_v1 SET is_selected=true WHERE week=w AND team_id=t2 AND seat_no=20;
  RAISE EXCEPTION 'EXPECTED_SECOND_SELECTED_REJECTION';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 UPDATE farm_v2_terrace.team_seats_v1
 SET occupant_id=b,occupant_team_lane=1,seated_at=now_open+interval '4 min'
 WHERE week=w AND team_id=t1 AND seat_no=50;
 ASSERT NOT EXISTS (SELECT FROM farm_v2_terrace.first_team_seat_v1(b,now_open+interval '3 min'));
 ASSERT (SELECT seat_no FROM farm_v2_terrace.first_team_seat_v1(b,now_open+interval '4 min'))=50;
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.team_seats_v1','SELECT');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.team_seats_v1','INSERT');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)','EXECUTE');
END $test$;
ROLLBACK;
SELECT 'TERRACE_TEAM_SEATS_V1_NATIVE_PASS' AS result;