\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE w date := '2026-12-14'; t uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 a uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 b uuid:='cccccccc-cccc-cccc-cccc-cccccccccccc';
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at) VALUES(w,t,1,a,1,w);
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,8),(w,t,12);
 INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES(w,t,8,64,63,'soil',120),(w,t,12,120,119,'rock',400);
 BEGIN INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES(w,t,12,120,120,'rock',400); RAISE EXCEPTION 'slot 120 accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES(w,t,8,120,64,'rock',400); RAISE EXCEPTION 'invalid count accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES(w,t,12,120,0,'soil',121); RAISE EXCEPTION 'invalid barrier accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 VALUES(w,t,1,w,2,0);
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 VALUES(w,t,a,7,40);
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b WHERE week=w AND team_id=t AND seat_no=1;
 IF (SELECT mark_taps FROM farm_v2_terrace.live_seat_day_v1 WHERE week=w AND team_id=t AND seat_no=1)<>2
 OR NOT EXISTS(SELECT 1 FROM farm_v2_terrace.live_actor_team_scores_v1 WHERE actor_id=a AND marks=7)
 OR EXISTS(SELECT 1 FROM farm_v2_terrace.live_actor_team_scores_v1 WHERE actor_id=b) THEN
 RAISE EXCEPTION 'seat inheritance or immutable actor ownership failed'; END IF;
 IF (SELECT day FROM farm_v2_terrace.live_clock_v1('2026-12-14 04:59:59+08'))<>w-1
 OR (SELECT day FROM farm_v2_terrace.live_clock_v1('2026-12-14 05:00:00+08'))<>w
 OR NOT (SELECT weekly_closed FROM farm_v2_terrace.live_clock_v1('2026-12-14 05:00:00+08'))
 OR (SELECT weekly_closed FROM farm_v2_terrace.live_clock_v1('2026-12-14 08:00:00+08')) THEN
 RAISE EXCEPTION 'Taipei day/week boundary mismatch'; END IF;
 IF has_table_privilege('farm_v2_runtime','farm_v2_terrace.live_tiles_v1','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('authenticated','farm_v2_terrace.live_clock_v1(timestamptz)','EXECUTE') THEN
 RAISE EXCEPTION 'runtime ACL broad'; END IF;
END
$proof$;
ROLLBACK;
