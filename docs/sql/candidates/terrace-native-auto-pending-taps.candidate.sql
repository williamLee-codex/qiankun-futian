-- Read-only TAP work remaining; this does not imply completion of other daily interactions.
-- Owner-only due discovery. No claims, writes, grants or cron activation.
-- Worker must revalidate day, control, active identity, paid entitlement,
-- current seat tenure and opt-in under the native team/seat locks at execution.
CREATE FUNCTION farm_v2_terrace.read_due_native_auto_pending_taps_v1(
 p_at timestamptz,p_after_team uuid DEFAULT NULL,p_after_actor uuid DEFAULT NULL,p_limit integer DEFAULT 32
) RETURNS TABLE(week date,day date,team_id uuid,actor_id uuid,seated_at timestamptz,opt_in_revision int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $read$
 SELECT c.week,c.day,o.team_id,o.actor_id,o.seated_at,o.revision
 FROM farm_v2_terrace.auto_hunt_daily_clock_v1(p_at) c
 JOIN farm_v2_terrace.auto_hunt_run_control_v1 ctl ON ctl.singleton AND ctl.enabled
 JOIN farm_v2_terrace.auto_hunt_team_opt_in_v1 o ON o.week=c.week AND o.enabled
 JOIN farm_v2_terrace.team_seats_v1 s
  ON (s.week,s.team_id,s.occupant_id,s.seated_at)=(o.week,o.team_id,o.actor_id,o.seated_at)
 JOIN farm_v2_terrace.auto_hunt_entitlement_v1 e
  ON e.actor_id=o.actor_id AND e.acquired_at<=p_at
 WHERE c.reached AND c.day=(p_at AT TIME ZONE 'Asia/Taipei')::date AND o.seated_at<=p_at AND public.farm_v2_identity_active(o.actor_id) IS TRUE
   AND NOT EXISTS (SELECT FROM farm_v2_terrace.auto_hunt_native_tap_batches_v1 b
     WHERE (b.week,b.day,b.team_id,b.actor_id)=(c.week,c.day,o.team_id,o.actor_id))
   AND ((p_after_team IS NULL AND p_after_actor IS NULL) OR
        (p_after_team IS NOT NULL AND p_after_actor IS NOT NULL AND (o.team_id,o.actor_id)>(p_after_team,p_after_actor)))
   AND p_limit BETWEEN 1 AND 64
 ORDER BY o.team_id,o.actor_id
 LIMIT CASE WHEN p_limit BETWEEN 1 AND 64 THEN p_limit ELSE 0 END;
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_due_native_auto_pending_taps_v1(timestamptz,uuid,uuid,integer)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
