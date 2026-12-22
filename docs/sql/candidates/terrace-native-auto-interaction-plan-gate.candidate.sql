-- Closed Auto Hunt plan boundary. Only a proven exhausted allowance is
-- equivalent to an empty plan. A positive balance is not an approved plan.
BEGIN;
CREATE FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS text[] LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $plan$
DECLARE c record; team_used bigint; all_used bigint;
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
 -- No approved positive server plan source. Never infer one from QA ambients.
 RETURN NULL;
END $plan$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
