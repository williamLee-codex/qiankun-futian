\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE w date:='2026-12-14'; a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 b uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; ts timestamptz; t uuid;
 d int; lane int; n int; k text; atime timestamptz:='2026-12-14 08:00+08';
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 FOR lane IN 1..4 LOOP
  t:=('cccccccc-cccc-cccc-cccc-00000000000'||lane)::uuid;
  INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 END LOOP;
 FOR d IN 0..6 LOOP
  ts:=atime+make_interval(days=>d);
  FOR lane IN 1..3 LOOP
   t:=('cccccccc-cccc-cccc-cccc-00000000000'||lane)::uuid;
   IF d=0 AND lane=1 THEN
    INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
     VALUES(w,t,1,a,1,atime),(w,t,2,NULL,NULL,NULL);
   END IF;
   FOR n IN 1..3 LOOP
    k:=format('mark-%s-%s-%s',d,lane,n);
    IF farm_v2_terrace.reserve_personal_score_v1(a,k,t,w,1::smallint,ts,'mark',120,37)<>37 THEN RAISE EXCEPTION 'valid occupancy rejected'; END IF;
    INSERT INTO farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt)
     VALUES(a,k,t,w,1,'tap','{}','{"status":"ok"}');
   END LOOP;
   IF d=0 AND lane=1 THEN
    UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL,occupant_team_lane=NULL,seated_at=NULL WHERE week=w AND team_id=t AND seat_no=1;
    UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=a,occupant_team_lane=1,seated_at=atime WHERE week=w AND team_id=t AND seat_no=2;
   END IF;
   IF farm_v2_terrace.reserve_personal_score_v1(a,format('fourth-%s-%s',d,lane),t,w,1::smallint,ts,'mark',120,37)<>0 THEN
    RAISE EXCEPTION 'fourth daily bypass (including new request after seat change)'; END IF;
  END LOOP;
 END LOOP;
 t:='cccccccc-cccc-cccc-cccc-000000000004';
 IF farm_v2_terrace.reserve_personal_score_v1(a,'different-team',t,w,1::smallint,ts,'mark',120,37)<>0 THEN RAISE EXCEPTION 'weekly bypass on new team'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.reserve_personal_score_v1(a,'mark-0-1-1',t,w,1::smallint,ts,'mark',120,37);
  RAISE EXCEPTION 'duplicate accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF farm_v2_terrace.reserve_personal_score_v1(b,'mark-0-1-1',t,w,13::smallint,ts,'mark',120,37)<>37 THEN RAISE EXCEPTION 'cross-actor alias'; END IF;
 INSERT INTO farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt)
 VALUES(b,'mark-0-1-1',t,w,13,'gonggong','{}','{"status":"ok"}');
 IF farm_v2_terrace.reserve_personal_score_v1(b,'assist',t,w,1::smallint,ts,'assist',120,37)<>0 THEN RAISE EXCEPTION 'assist scored'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.personal_score_receipts_v1 WHERE actor_id=a)<>63 THEN RAISE EXCEPTION 'weekly count diverged'; END IF;
 IF has_table_privilege('farm_v2_runtime','farm_v2_terrace.personal_score_receipts_v1','SELECT,INSERT,UPDATE') THEN RAISE EXCEPTION 'role leak'; END IF;
END
$proof$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
