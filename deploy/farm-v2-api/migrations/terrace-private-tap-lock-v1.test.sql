\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE w date:='2026-12-14'; t uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 a uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; b uuid:='cccccccc-cccc-cccc-cccc-cccccccccccc';
 atime timestamptz:='2026-12-14 08:00:00+08'; got jsonb;
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal)
 VALUES(w,t,1,a,1,atime,'vice_captain',1);
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,1);
 INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT w,t,1,16,i,'rock',CASE i WHEN 0 THEN 0 WHEN 1 THEN 250 WHEN 4 THEN 300 ELSE 400 END FROM generate_series(0,15) i;
 IF farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,NULL,true,atime)->>'status'<>'layout_unavailable' THEN RAISE EXCEPTION 'missing geometry admitted'; END IF;
 INSERT INTO farm_v2_terrace.live_tile_geometry_v1
 SELECT w,t,1,i,i/4,i%4,i=1 FROM generate_series(0,15) i;
 IF farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,5::smallint,false,atime)->>'status'<>'slot_not_strikeable' THEN RAISE EXCEPTION 'diagonal illegal'; END IF;
 got:=farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,NULL,true,atime);
 IF got->>'slot'<>'4' OR got->>'kind'<>'mark' THEN RAISE EXCEPTION 'highest eligible auto wrong %',got; END IF;
 got:=farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,1::smallint,false,atime);
 IF got->>'slot'<>'1' OR got->>'barrier'<>'250' THEN RAISE EXCEPTION 'legal manual wrong %',got; END IF;
 IF farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,NULL,true,atime-interval '3 hours')->>'status'<>'weekly_closed'
 OR farm_v2_terrace.lock_private_tap_v1(a,t,w-7,1::smallint,NULL,true,atime)->>'status'<>'stale_scope'
 OR farm_v2_terrace.lock_private_tap_v1(b,t,w,1::smallint,NULL,true,atime)->>'status'<>'not_member' THEN
  RAISE EXCEPTION 'bad auth/time admission'; END IF;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 VALUES(w,t,1,w,3,1);
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=b WHERE week=w AND team_id=t AND seat_no=1;
 got:=farm_v2_terrace.lock_private_tap_v1(b,t,w,1::smallint,NULL,true,atime);
 IF got->>'kind'<>'assist' OR got->>'assistLimit'<>'2' OR got->>'assistTaps'<>'1' THEN RAISE EXCEPTION 'seat not inherited %',got; END IF;
 UPDATE farm_v2_terrace.live_seat_day_v1 SET assist_taps=2 WHERE week=w AND team_id=t AND seat_no=1;
 IF farm_v2_terrace.lock_private_tap_v1(b,t,w,1::smallint,NULL,true,atime)->>'status'<>'daily_limit'
 OR farm_v2_terrace.lock_private_tap_v1(a,t,w,1::smallint,NULL,true,atime)->>'status'<>'not_member' THEN RAISE EXCEPTION 'counter/removed actor bypass'; END IF;
 IF has_function_privilege('farm_v2_runtime','farm_v2_terrace.lock_private_tap_v1(uuid,uuid,date,smallint,smallint,boolean,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'runtime grant'; END IF;
END
$proof$;
ROLLBACK;
