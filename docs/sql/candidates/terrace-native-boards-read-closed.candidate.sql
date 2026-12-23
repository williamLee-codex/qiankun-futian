-- Prospective, closed release candidate: use exactly the already-reviewed
-- native seat-mark scores/replay logic, but no legacy epoch fallback and no
-- stored player aliases or Google names. Approved weekly team identity only.
-- No table, data, publication, reward, schedule, or ownership changes.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_native_boards_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS (SELECT FROM unnest(ARRAY['farm_v2_terrace.board_source_epochs_v1','farm_v2_terrace.board_team_scores_v1',
  'farm_v2_terrace.weekly_team_identity_v1','farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.native_seat_mark_closures_v1',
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
DECLARE c record; answer jsonb; atime timestamptz:=statement_timestamp();
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(statement_timestamp());
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.board_source_epochs_v1 e WHERE e.week=c.week
   AND e.canonical_source_version='native-terrace-seat-marks-v1') THEN RETURN NULL; END IF;
 WITH teams AS (
  SELECT i.team_id,i.display_name AS team_name,coalesce(s.harmony,0) value
  FROM farm_v2_terrace.weekly_team_identity_v1 i
  JOIN farm_v2_terrace.team_weeks_v1 t USING(week,team_id)
  LEFT JOIN farm_v2_terrace.live_team_scores_v1 s USING(week,team_id)
  WHERE i.week=c.week AND length(btrim(i.display_name)) BETWEEN 1 AND 120
    AND i.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND i.display_name !~ '[[:cntrl:]]'
 ), unsettled AS (
  SELECT 1 FROM farm_v2_terrace.native_seat_mark_entries_v1 e
  LEFT JOIN farm_v2_terrace.native_seat_mark_closures_v1 f USING(week,team_id,day,seat_no)
  WHERE e.week=c.week AND e.day<c.day AND f.seat_no IS NULL LIMIT 1
 ), with_seat AS (
  SELECT s.occupant_id actor_id,m.team_id,sum(m.marks) marks
  FROM farm_v2_terrace.native_seat_mark_entries_v1 m JOIN farm_v2_terrace.team_seats_v1 s USING(week,team_id,seat_no)
  WHERE m.week=c.week AND m.day=c.day AND s.occupant_id IS NOT NULL AND s.seated_at<=atime AND m.earned_at<=atime
  GROUP BY s.occupant_id,m.team_id
 ), by_team AS (
  SELECT o.actor_id,o.team_id,sum(o.marks)::bigint AS value FROM (
   SELECT * FROM with_seat UNION ALL
   SELECT recipient,team_id,marks FROM farm_v2_terrace.native_seat_mark_closures_v1
   WHERE week=c.week AND recipient IS NOT NULL AND cutoff_at<=atime
  ) o GROUP BY o.actor_id,o.team_id
 ), breaks AS (
  SELECT a.actor_id,a.team_id,a.effective_base_breaks value FROM farm_v2_terrace.live_actor_team_scores_v1 a
  WHERE a.week=c.week AND a.effective_base_breaks>0
 ), missing AS (
  SELECT 1 FROM by_team p LEFT JOIN teams t USING(team_id) WHERE t.team_id IS NULL
  UNION ALL SELECT 1 FROM breaks p LEFT JOIN teams t USING(team_id) WHERE t.team_id IS NULL
  UNION ALL SELECT 1 FROM farm_v2_terrace.live_team_scores_v1 s LEFT JOIN teams t USING(team_id)
   WHERE s.week=c.week AND t.team_id IS NULL
  UNION ALL SELECT 1 FROM farm_v2_terrace.team_weeks_v1 w LEFT JOIN teams t USING(team_id)
   WHERE w.week=c.week AND t.team_id IS NULL
 ), best_craft AS (
  SELECT DISTINCT ON(p.actor_id) p.actor_id,p.team_id,t.team_name,
   CASE WHEN p.actor_id=p_actor THEN '本人' ELSE '其他仙友' END AS player_name,p.value FROM by_team p
  JOIN teams t USING(team_id) ORDER BY p.actor_id,p.value DESC,p.team_id
 ), best_breach AS (
  SELECT DISTINCT ON(p.actor_id) p.actor_id,p.team_id,t.team_name,
   CASE WHEN p.actor_id=p_actor THEN '本人' ELSE '其他仙友' END AS player_name,p.value FROM breaks p
  JOIN teams t USING(team_id) ORDER BY p.actor_id,p.value DESC,p.team_id
 ), ranked_teams AS (SELECT rank() OVER(ORDER BY value DESC) rank,* FROM teams),
 ranked_craft AS (SELECT rank() OVER(ORDER BY value DESC) rank,* FROM best_craft),
 ranked_break AS (SELECT rank() OVER(ORDER BY value DESC) rank,* FROM best_breach)
 SELECT CASE WHEN EXISTS(SELECT FROM unsettled) OR EXISTS(SELECT FROM missing) OR NOT EXISTS(SELECT FROM teams)
 THEN NULL ELSE jsonb_build_object(
  'harmony',(SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',team_name,'team',team_name,'value',value) ORDER BY rank,team_id) FROM ranked_teams),
  'craft',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM ranked_craft),'[]'),
  'breach',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM ranked_break),'[]')
 ) END INTO answer;
 RETURN answer;
END $native$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_native_only_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_native_only_v1(uuid) TO farm_v2_runtime;
COMMIT;
