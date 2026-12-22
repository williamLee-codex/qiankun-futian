-- Closed native interaction adapter. The owner-only plan resolver must
-- return exactly the still-authorized ordered ambients for this team/day
-- using the approved planner, not client input or an invented default.
-- An explicit empty array means no interactions remain; NULL is unknown.
BEGIN;
CREATE FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $interactions$
DECLARE
 seat_since timestamptz;
 qualification jsonb;
 plan_ text[];
 layer_ smallint;
 receipt jsonb;
 key_ text;
 i integer;
 team_used bigint;
 all_used bigint;
 remaining_ bigint;
BEGIN
 IF to_regprocedure('farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_PLAN_UNAVAILABLE'; END IF;
 IF to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') IS NULL
    OR to_regclass('farm_v2_terrace.native_event_interactions_v1') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_NATIVE_EVENT_UNAVAILABLE'; END IF;

 SELECT seated_at INTO STRICT seat_since FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor);
 qualification:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
   p_actor,p_team,p_week,p_day,seat_since);
 IF qualification->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_QUALIFICATION_UNCONFIRMED'; END IF;

 -- Serialize the plan read against the exact native interaction writer,
 -- which takes this player/week lock after the team lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 SELECT count(*) FILTER(WHERE team_id=p_team),count(*) INTO team_used,all_used
 FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=p_actor AND day=p_day;
 remaining_:=greatest(0,least(3-team_used,9-all_used));
 plan_:=farm_v2_terrace.read_native_auto_interaction_plan_v1(p_actor,p_team,p_week,p_day);
 IF plan_ IS NULL OR cardinality(plan_) IS DISTINCT FROM remaining_ OR
    (cardinality(plan_)>0 AND (array_ndims(plan_) IS DISTINCT FROM 1 OR array_lower(plan_,1) IS DISTINCT FROM 1))
    OR EXISTS (SELECT FROM unnest(plan_) AS x(ambient) WHERE ambient IS NULL OR ambient !~ '^ambient-0[1-6]$')
    OR (SELECT count(DISTINCT ambient) FROM unnest(plan_) AS x(ambient))<>cardinality(plan_)
    OR EXISTS (SELECT FROM farm_v2_terrace.native_event_interactions_v1 e
       WHERE (e.actor_id,e.team_id,e.week,e.day)=(p_actor,p_team,p_week,p_day)
          AND e.ambient=ANY(plan_))
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_PLAN_INVALID'; END IF;

 FOR i IN 1..cardinality(plan_) LOOP
   -- An earlier interaction can change the layer. Read the already-locked
   -- authoritative board again; do not silently spend attempts in Buzhou.
   SELECT min(layer_no) INTO layer_ FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
   IF layer_ IS NULL OR layer_ NOT BETWEEN 1 AND 12
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_LAYER_UNAVAILABLE'; END IF;
   key_:=format('auto-event:v1:%s:%s:%s',p_team,to_char(p_day,'YYYY-MM-DD'),i);
   IF EXISTS (SELECT FROM farm_v2_terrace.native_event_interactions_v1
              WHERE (actor_id,request_key)=(p_actor,key_))
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_ORPHANED_REPLAY'; END IF;

   receipt:=farm_v2_terrace.commit_native_event_interaction_v1(
     p_actor,key_,p_team,p_week,layer_,plan_[i]);
   IF coalesce(receipt->>'status','') NOT IN ('ok','none')
      OR receipt->>'ambient_id' IS DISTINCT FROM plan_[i]
      OR receipt->'week_key' IS DISTINCT FROM to_jsonb(p_week)
      OR receipt->'day_key' IS DISTINCT FROM to_jsonb(p_day)
      OR NOT EXISTS (SELECT FROM farm_v2_terrace.native_event_interactions_v1 e
         WHERE (e.actor_id,e.request_key,e.week,e.team_id,e.day,e.ambient)
             =(p_actor,key_,p_week,p_team,p_day,plan_[i]))
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_RECEIPT_UNCONFIRMED'; END IF;
 END LOOP;
 RETURN jsonb_build_object('status','ok','initial_remaining',cardinality(plan_),'applied',cardinality(plan_));
END $interactions$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
