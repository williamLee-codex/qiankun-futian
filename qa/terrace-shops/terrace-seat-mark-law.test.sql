\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-seat-mark-law-v1-up.sql

DO $scope$
BEGIN
 IF EXISTS(SELECT FROM (VALUES('authenticated'),('anon'),('service_role'),('farm_v2_runtime')) roles(r)
  WHERE has_function_privilege(r,'farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamptz)','EXECUTE')
     OR has_function_privilege(r,'farm_v2_terrace.close_native_seat_mark_days_v1(date,uuid,timestamptz)','EXECUTE')
     OR has_table_privilege(r,'farm_v2_terrace.native_seat_mark_entries_v1','SELECT,INSERT,UPDATE,DELETE'))
 THEN RAISE EXCEPTION 'SEAT_MARK_ACCESS_BROADENED'; END IF;
END $scope$;

BEGIN;
DO $live$
DECLARE
 a uuid:='d6800000-0000-4000-8000-000000000011'; b uuid:='d6800000-0000-4000-8000-000000000012';
 t uuid:='d6800000-0000-4000-8000-000000000001'; other uuid:='d6800000-0000-4000-8000-000000000002';
 c record; moment timestamptz:=clock_timestamp(); earned timestamptz; first_marks integer; replay_marks integer; shown jsonb;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(moment);
 IF c.weekly_closed THEN RAISE EXCEPTION 'RUN_LIVE_SEAT_QA_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 earned:=greatest((c.day+time '05:00') AT TIME ZONE 'Asia/Taipei',moment-interval '1 second');
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(c.week);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(c.week,t),(c.week,other);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(c.week,t,1,a,1,earned),(c.week,other,1,b,2,earned);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'today',t,c.week,1,'tap','{}','{"status":"ok","marks":4}');
 first_marks:=farm_v2_terrace.record_native_seat_marks_v1(a,'today',earned);
 replay_marks:=farm_v2_terrace.record_native_seat_marks_v1(a,'today',earned);
 shown:=farm_v2_terrace.read_native_seat_marks_at_v1(a,c.week,t,moment);
 IF first_marks<>4 OR replay_marks<>4 OR shown->>'total' IS DISTINCT FROM '4'
 THEN RAISE EXCEPTION 'LIVE_MARK_NOT_CREDITED_OR_REPLAYED: %, %, %',first_marks,replay_marks,shown; END IF;
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b,seated_at=moment WHERE (week,team_id,seat_no)=(c.week,t,1);
 IF (farm_v2_terrace.read_native_seat_marks_at_v1(a,c.week,t,moment)->>'total') IS DISTINCT FROM '0'
 OR (farm_v2_terrace.read_native_seat_marks_at_v1(b,c.week,t,moment)->>'today') IS DISTINCT FROM '4'
 OR (farm_v2_terrace.read_native_seat_marks_at_v1(b,c.week,other,moment)->>'total') IS DISTINCT FROM '0'
 OR farm_v2_terrace.close_native_seat_mark_days_v1(c.week,t,moment)<>0
 OR EXISTS(SELECT FROM farm_v2_terrace.live_actor_team_scores_v1)
 THEN RAISE EXCEPTION 'LIVE_MARK_NOT_SEAT_SCOPED'; END IF;
END $live$;
ROLLBACK;

BEGIN;
DO $closed$
DECLARE
 a uuid:='d6800000-0000-4000-8000-000000000011'; b uuid:='d6800000-0000-4000-8000-000000000012';
 t uuid:='d6800000-0000-4000-8000-000000000003'; w date:='2026-12-07'; d date:='2026-12-08';
 atime timestamptz:='2026-12-08 16:15:00+08'; boundary timestamptz:='2026-12-09 05:00:00+08';
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,atime),(w,t,2,NULL,NULL,NULL);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'yesterday',t,w,1,'tap','{}','{"status":"ok","marks":3}');
 IF farm_v2_terrace.record_native_seat_marks_v1(a,'yesterday',atime)<>3
 THEN RAISE EXCEPTION 'PAST_MARK_FIXTURE_NOT_ADMITTED'; END IF;
 -- Synthetic already-vacant historical seat, no test bypass of a live guard.
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(b,'vacated',t,w,1,'tap','{}','{"status":"ok","marks":5}');
 INSERT INTO farm_v2_terrace.native_seat_mark_entries_v1 VALUES(b,'vacated',w,t,2,d,5,atime,b,'tap');
 IF farm_v2_terrace.read_native_seat_marks_at_v1(a,w,t,boundary)->>'status' IS DISTINCT FROM 'unconfirmed'
 THEN RAISE EXCEPTION 'PAST_UNCLOSED_MARKS_WRONGLY_PUBLISHED'; END IF;
 BEGIN
  UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b,seated_at=boundary
   WHERE (week,team_id,seat_no)=(w,t,1);
  RAISE EXCEPTION 'COULD_STEAL_UNSETTLED_PREVIOUS_DAY';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEAT_MARK_PRIOR_DAY_UNSETTLED' THEN RAISE; END IF;
 END;
 IF farm_v2_terrace.close_native_seat_mark_days_v1(w,t,boundary-interval '1 microsecond')<>0
 THEN RAISE EXCEPTION 'MARK_DAY_CLOSED_EARLY'; END IF;
 IF farm_v2_terrace.close_native_seat_mark_days_v1(w,t,boundary)<>2
 OR farm_v2_terrace.close_native_seat_mark_days_v1(w,t,boundary)<>0
 THEN RAISE EXCEPTION 'MARK_DAILY_CLOSE_NOT_IDEMPOTENT'; END IF;
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b,seated_at=boundary
  WHERE (week,team_id,seat_no)=(w,t,1);
 IF (farm_v2_terrace.read_native_seat_marks_at_v1(a,w,t,boundary)->>'settled') IS DISTINCT FROM '3'
 OR (farm_v2_terrace.read_native_seat_marks_at_v1(b,w,t,boundary)->>'total') IS DISTINCT FROM '0'
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_closures_v1 WHERE (week,team_id,day,seat_no)=(w,t,d,2)
  AND marks=5 AND recipient IS NULL)
 OR EXISTS(SELECT FROM farm_v2_terrace.live_actor_team_scores_v1)
 THEN RAISE EXCEPTION 'SETTLED_MARKS_MOVED_OR_VACANT_MARKS_REVIVED'; END IF;
END $closed$;
ROLLBACK;
SELECT 'FARM_TERRACE_NATIVE_SEAT_MARK_LAW_PG16_PASS';


\ir ../../deploy/farm-v2-api/migrations/terrace-grid-boards-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-native-boards-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-seat-mark-boards-v1-up.sql
BEGIN;
DO $scoring$
DECLARE
 a uuid:='d6800000-0000-4000-8000-000000000011'; b uuid:='d6800000-0000-4000-8000-000000000012';
 ta uuid:='d6800000-0000-4000-8000-000000000001'; tb uuid:='d6800000-0000-4000-8000-000000000002';
 c record; m record; earned timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(earned);
 IF c.weekly_closed THEN RAISE EXCEPTION 'RUN_BOARD_QA_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(c.week);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(c.week,ta),(c.week,tb);
 INSERT INTO farm_v2_terrace.board_source_epochs_v1 VALUES(c.week,'native-terrace-seat-marks-v1');
 INSERT INTO farm_v2_terrace.board_team_scores_v1 VALUES(c.week,ta,'alpha',100),(c.week,tb,'beta',50);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at) VALUES
   (c.week,ta,1,a,1,earned),(c.week,tb,1,a,2,earned),(c.week,ta,2,b,1,earned);
 FOR m IN SELECT * FROM (VALUES(a,ta,'a-alpha',7,220),(a,tb,'a-beta',6,260),(b,ta,'b-alpha',10,150))
  p(actor,team_id,key_,marks,breaks)
 LOOP
  PERFORM farm_v2_terrace.complete_mutation_receipt_v1(m.actor,m.key_,m.team_id,c.week,1,'tap','{}',
    jsonb_build_object('status','ok','marks',m.marks));
  PERFORM farm_v2_terrace.record_native_seat_marks_v1(m.actor,m.key_,earned);
  INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 VALUES(c.week,m.team_id,m.actor,999,m.breaks);
 END LOOP;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 VALUES(c.week,ta,100),(c.week,tb,50);
 INSERT INTO farm_v2_terrace.board_player_team_scores_v1 VALUES
  (c.week,ta,a,'player-a',1000,9000),(c.week,tb,a,'player-a',1000,9000);
END $scoring$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $no_alias$
BEGIN
 IF farm_v2_terrace.read_grid_boards_v1('d6800000-0000-4000-8000-000000000011') IS NOT NULL
 THEN RAISE EXCEPTION 'SEAT_MARK_BOARD_PUBLISHED_WITHOUT_NAME_COVERAGE'; END IF;
END $no_alias$;
RESET SESSION AUTHORIZATION;
INSERT INTO farm_v2_terrace.board_player_team_scores_v1
 SELECT week,team_id,'d6800000-0000-4000-8000-000000000012','player-b',0,0 FROM farm_v2_terrace.board_team_scores_v1 WHERE team_name='alpha';
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $board$
DECLARE o jsonb:=farm_v2_terrace.read_grid_boards_v1('d6800000-0000-4000-8000-000000000011');
BEGIN
 IF o#>>'{craft,0,player}' IS DISTINCT FROM 'player-b'
 OR o#>>'{craft,0,value}' IS DISTINCT FROM '10'
 OR o#>>'{craft,1,value}' IS DISTINCT FROM '7'
 OR o#>>'{craft,1,team}' IS DISTINCT FROM 'alpha'
 OR o#>>'{breach,0,team}' IS DISTINCT FROM 'beta'
 OR o#>>'{breach,0,value}' IS DISTINCT FROM '260'
 OR o#>>'{harmony,0,value}' IS DISTINCT FROM '100'
 OR jsonb_array_length(o->'craft') IS DISTINCT FROM 2
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_grid_boards_before_seat_marks_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'SEAT_MARK_BOARD_CROSS_TEAM_OR_LEGACY_LEAK: %',o; END IF;
END $board$;
RESET SESSION AUTHORIZATION;
ROLLBACK;
SELECT 'FARM_TERRACE_NATIVE_SEAT_MARK_SINGLE_TEAM_BOARD_PG16_PASS';
