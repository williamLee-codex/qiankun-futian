-- Owner-only Auto Hunt planner. Uniformly sample the six approved ambients
-- without replacement, excluding this player/team/day completed interactions.
BEGIN;
CREATE FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS text[] LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $plan$
DECLARE c record; team_used bigint; all_used bigint; remaining_ bigint; plan_ text[];
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
    OR NOT isfinite(p_week) OR NOT isfinite(p_day)
 THEN RETURN NULL; END IF;
 SELECT * INTO STRICT c FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
 IF c.reached IS DISTINCT FROM true OR
    (c.week,c.day) IS DISTINCT FROM (p_week,p_day) THEN RETURN NULL; END IF;
 -- Follow the native writer's exact actor/week serialization. The caller
 -- already holds the qualification and team locks before entering here.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 SELECT count(*) FILTER(WHERE team_id=p_team), count(*) INTO team_used,all_used
 FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=p_actor AND day=c.day;
 IF team_used>=3 OR all_used>=9 THEN RETURN ARRAY[]::text[]; END IF;
 remaining_:=least(3-team_used,9-all_used);
 -- A random permutation makes every remaining ambient equally likely.
 -- The existing actor/week lock covers the native ledger, including manual
 -- interactions with both "ok" and "none" receipts.
 SELECT array_agg(ambient ORDER BY draw) INTO plan_
 FROM (
   SELECT a.ambient, random() AS draw
   FROM unnest(ARRAY['ambient-01','ambient-02','ambient-03',
                     'ambient-04','ambient-05','ambient-06']::text[]) a(ambient)
   WHERE NOT EXISTS (
     SELECT FROM farm_v2_terrace.native_event_interactions_v1 e
     WHERE (e.actor_id,e.team_id,e.week,e.day,e.ambient)
          =(p_actor,p_team,p_week,p_day,a.ambient))
   ORDER BY draw LIMIT remaining_
 ) picked;
 -- A positive allowance with an incomplete authority result is not empty.
 IF cardinality(plan_) IS DISTINCT FROM remaining_ THEN RETURN NULL; END IF;
 RETURN plan_;
END $plan$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
