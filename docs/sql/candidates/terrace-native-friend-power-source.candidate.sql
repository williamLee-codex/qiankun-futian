-- Private 664 strike input from the co-located Core friendship authority.
-- Does not set the strike formula, outcomes, or award anything.
BEGIN;
DO $require$
BEGIN
 IF to_regclass('public.platform_friendships') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_CORE_FRIEND_SOURCE_REQUIRED'; END IF;
END $require$;
CREATE FUNCTION farm_v2_terrace.lock_native_strike_friend_count_v1(
 p_actor uuid,p_team uuid,p_week date,p_at timestamptz
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $friends$
DECLARE total integer;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.week_clock_v1(p_at) c WHERE c.week=p_week AND NOT c.weekly_closed)
 THEN RAISE EXCEPTION 'TERRACE_FRIEND_SCOPE_UNVERIFIED'; END IF;
 -- Call under the normal native tap lock order; don't establish a second team policy.
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE
  (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_FRIEND_SCOPE_UNVERIFIED'; END IF;
 -- One snapshot of the real active, unblocked bilateral rows. Hold those
 -- relationships through settlement; a later new friendship applies next hit.
 SELECT count(*)::int INTO total FROM (
   SELECT f.user_a_id,f.user_b_id FROM public.platform_friendships f
   WHERE p_actor IN(f.user_a_id,f.user_b_id) AND f.status='active'
   AND f.blocked_by_user_id IS NULL
   ORDER BY f.user_a_id,f.user_b_id
   LIMIT 80 FOR SHARE
 ) friends;
 RETURN total;
END $friends$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_native_strike_friend_count_v1(uuid,uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
