-- Prospective, closed release candidate: use exactly the already-reviewed
-- native seat-mark read adapter, but never allow its legacy epoch fallback.
-- No table, data, publication, reward, schedule, or ownership changes.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_native_boards_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS (SELECT FROM unnest(ARRAY['farm_v2_terrace.board_source_epochs_v1','farm_v2_terrace.board_team_scores_v1',
  'farm_v2_terrace.board_player_team_scores_v1','farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.native_seat_mark_closures_v1',
  'farm_v2_terrace.live_team_scores_v1','farm_v2_terrace.live_actor_team_scores_v1']) r WHERE to_regclass(r) IS NULL)
 OR to_regprocedure('farm_v2_terrace.live_clock_v1(timestamptz)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.read_grid_boards_v1(uuid)')
  AND p.provolatile='s' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=current_setting('farm_v2.terrace_native_boards_source_sha256',true)
  AND pg_get_functiondef(p.oid) LIKE '%native-terrace-seat-marks-v1%'
  AND pg_get_functiondef(p.oid) LIKE '%native_seat_mark_closures_v1%')
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_BOARDS_SOURCE_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_terrace.read_grid_boards_native_only_v1(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $native$
DECLARE c record;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(statement_timestamp());
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.board_source_epochs_v1 e WHERE e.week=c.week
   AND e.canonical_source_version='native-terrace-seat-marks-v1') THEN RETURN NULL; END IF;
 RETURN farm_v2_terrace.read_grid_boards_v1(p_actor);
END $native$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_native_only_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_native_only_v1(uuid) TO farm_v2_runtime;
COMMIT;
