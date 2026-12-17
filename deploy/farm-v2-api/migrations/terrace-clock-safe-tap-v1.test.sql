\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE a uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 t uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; got jsonb;
 w date:=(SELECT week FROM farm_v2_terrace.live_clock_v1(clock_timestamp()));
 stale date:=w-14;
BEGIN
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w),(stale);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t),(stale,t);
 INSERT INTO farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt)
 VALUES(a,'historical',t,stale,1,'tap','{"slot":0,"auto":false}','{"status":"ok","historical":true}');
 got:=farm_v2_terrace.begin_clock_safe_tap_v1(a,'historical',t,stale,1::smallint,0::smallint,false);
 IF got<>'{"status":"replay","receipt":{"status":"ok","historical":true}}'::jsonb
 THEN RAISE EXCEPTION 'stale exact replay must precede live guards %',got; END IF;
 got:=farm_v2_terrace.begin_clock_safe_tap_v1(a,'new-stale',t,stale,1::smallint,0::smallint,false);
 IF got->>'status' NOT IN ('stale_scope','weekly_closed') THEN RAISE EXCEPTION 'old week admitted %',got; END IF;
 IF (SELECT NOT weekly_closed FROM farm_v2_terrace.live_clock_v1('2026-12-14 05:00+08')) OR
 (SELECT weekly_closed FROM farm_v2_terrace.live_clock_v1('2026-12-14 08:00+08'))
 THEN RAISE EXCEPTION 'Taipei boundaries changed'; END IF;
 IF NOT (SELECT weekly_closed FROM farm_v2_terrace.live_clock_v1(clock_timestamp())) THEN
   INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
    VALUES(w,t,1,a,1,clock_timestamp()-interval '1 hour');
   INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,1);
   INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT w,t,1,16,i,'soil',120 FROM generate_series(0,15) i;
   INSERT INTO farm_v2_terrace.live_tile_geometry_v1 SELECT w,t,1,i,i/4,i%4,i=0 FROM generate_series(0,15) i;
   got:=farm_v2_terrace.begin_clock_safe_tap_v1(a,'new',t,w,1::smallint,0::smallint,false);
   IF got->>'status'<>'ok' OR got->'receiptParameters'<>'{"slot":0,"auto":false}'::jsonb
    OR (got->>'authorityAt')::timestamptz<transaction_timestamp()
    OR (got->>'authorityAt')::timestamptz>clock_timestamp()
    OR EXISTS(SELECT 1 FROM farm_v2_terrace.mutation_receipts_v1 WHERE request_key='new')
   THEN RAISE EXCEPTION 'live lock must prove clock without mutation %',got; END IF;
 END IF;
 IF has_function_privilege('farm_v2_runtime','farm_v2_terrace.begin_clock_safe_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'owner-only privilege failed'; END IF;
END
$proof$;
ROLLBACK;
