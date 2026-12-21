BEGIN;
DO $proof$
DECLARE w date:='2026-12-14';t uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';a uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; atime timestamptz:='2026-12-14 08:00+08'; r jsonb;
BEGIN
 IF farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w,1::smallint,atime)->>'status'<>'disabled' THEN RAISE EXCEPTION 'default gate'; END IF;
 PERFORM set_config('farm_v2.terrace_isolated','synthetic-proof-only',true);
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal)
 VALUES(w,t,1,a,1,atime,'vice_captain',1);
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,1);
 INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT w,t,1,16,i,'rock',400 FROM generate_series(0,15) i;
 INSERT INTO farm_v2_terrace.live_tile_geometry_v1 SELECT w,t,1,i,i/4,i%4,i=0 FROM generate_series(0,15) i;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 VALUES(w,t,1,w,3,2);
 IF farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w,1::smallint,atime)->>'status'<>'daily_limit' THEN RAISE EXCEPTION 'quota'; END IF;
 DELETE FROM farm_v2_terrace.live_seat_day_v1;
 BEGIN
   r:=farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w,1::smallint,atime);
   IF r->>'status'<>'admitted_not_executed' THEN RAISE EXCEPTION 'admission %',r; END IF;
   RAISE EXCEPTION USING ERRCODE='XZ001', MESSAGE='injected fault';
 EXCEPTION WHEN SQLSTATE 'XZ001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.auto_hunt_daily_job_qa_v1) THEN RAISE EXCEPTION 'failed admission committed'; END IF;
 IF farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w,1::smallint,atime)->>'status'<>'admitted_not_executed'
 OR farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w,1::smallint,atime)->>'status'<>'already_admitted'
 OR farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(a,t,w,w+1,1::smallint,atime)->>'status'<>'stale_scope'
 THEN RAISE EXCEPTION 'retry/stale handling'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.auto_hunt_daily_job_qa_v1)<>1
 OR EXISTS(SELECT 1 FROM farm_v2_terrace.live_tiles_v1 WHERE barrier<>400)
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(uuid,uuid,date,date,smallint,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'receipt isolation'; END IF;
END $proof$;
ROLLBACK;
