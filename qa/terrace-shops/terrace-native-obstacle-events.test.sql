\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-obstacle-events-v1-up.sql
DO $proof$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001';
 t uuid:='d6000000-0000-4000-8000-000000000001'; w date; paused boolean;
 r jsonb; before_sum bigint; after_sum bigint; atime timestamptz:=clock_timestamp(); reply jsonb;
BEGIN
 SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(atime);
 IF paused THEN RAISE EXCEPTION 'RUN_EVENT_PROOF_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,atime-interval '1 minute');
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,t);
 SELECT sum(barrier) INTO before_sum FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no)=(w,t,1);
 r:=farm_v2_terrace.apply_obstacle_event_v1(a,'event-test',t,w,1::smallint,'descent-01',4,atime);
 SELECT sum(barrier) INTO after_sum FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no)=(w,t,1);
 IF r#>>'{event,sprite_code}' IS DISTINCT FROM 'descent-01' OR jsonb_array_length(r->'targets')<>3
 OR r#>>'{event,event_id}' IS NULL OR (SELECT count(DISTINCT x->>'slot') FROM jsonb_array_elements(r->'targets') x)<>3
 OR (SELECT harmony FROM farm_v2_terrace.live_team_scores_v1 WHERE (week,team_id)=(w,t))<>before_sum-after_sum
 OR EXISTS(SELECT FROM farm_v2_terrace.live_actor_team_scores_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.live_seat_day_v1)
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_RECEIPT_OR_HARMONY'; END IF;
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'event-test',t,w,1,'tap','{}',
   jsonb_build_object('status','ok','damage',90,'event',r->'event'));
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 IF r IS DISTINCT FROM farm_v2_terrace.apply_obstacle_event_v1(a,'event-test',t,w,1::smallint,'descent-01',4,atime)
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_REPLAY'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.apply_obstacle_event_v1(a,'unmapped-test',t,w,1::smallint,'ambient-01',4,atime);
  RAISE EXCEPTION 'UNKNOWN_ART_EVENT_APPLIED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_OBSTACLE_EVENT_MAPPING_UNVERIFIED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM farm_v2_terrace.apply_obstacle_event_v1(a,'wrong-tier-test',t,w,1::smallint,'descent-01',2,atime);
  RAISE EXCEPTION 'OBSTACLE_EVENT_ACCEPTED_WRONG_TIER';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_OBSTACLE_EVENT_MAPPING_UNVERIFIED' THEN RAISE; END IF;
 END;
 BEGIN
  reply:=farm_v2_terrace.apply_obstacle_event_v1(a,'bad-receipt',t,w,1::smallint,'resonance-01',2,atime);
  PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'bad-receipt',t,w,1,'tap','{}',
   jsonb_build_object('status','ok','damage',90,'event',jsonb_set(reply->'event','{sprite_code}','"manifest-01"')));
  SET CONSTRAINTS farm_v2_terrace.obstacle_event_verified_at_commit IMMEDIATE;
  RAISE EXCEPTION 'EVENT_BAD_RECEIPT_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_OBSTACLE_EVENT_UNLINKED' THEN RAISE; END IF;
 END;
 IF (SELECT sum(barrier) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no)=(w,t,1))<>after_sum
 OR (SELECT count(*) FROM farm_v2_terrace.native_obstacle_event_v1)<>1
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.apply_obstacle_event_v1(uuid,text,uuid,date,smallint,text,integer,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_EVENT_ROLLBACK_OR_SCOPE'; END IF;
END $proof$;
\echo TERRACE_NATIVE_KNOWN_OBSTACLE_EVENTS_PG16_PASS
