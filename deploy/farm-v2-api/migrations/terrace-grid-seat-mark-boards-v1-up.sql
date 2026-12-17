-- Publication is explicit and forward-only by epoch. Other approved labels
-- and former source versions keep their already deployed query unchanged.
BEGIN;
ALTER FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) RENAME TO read_grid_boards_before_seat_marks_v1;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_before_seat_marks_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.read_grid_boards_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $board$
DECLARE c record; published text; answer jsonb; atime timestamptz:=statement_timestamp();
BEGIN
 IF p_actor_id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 SELECT canonical_source_version INTO published FROM farm_v2_terrace.board_source_epochs_v1 WHERE week=c.week;
 IF published IS DISTINCT FROM 'native-terrace-seat-marks-v1' THEN
  RETURN farm_v2_terrace.read_grid_boards_before_seat_marks_v1(p_actor_id);
 END IF;
 WITH teams AS (
  SELECT t.team_id,t.team_name,coalesce(s.harmony,0) value
  FROM farm_v2_terrace.board_team_scores_v1 t LEFT JOIN farm_v2_terrace.live_team_scores_v1 s USING(week,team_id)
  WHERE t.week=c.week AND t.team_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 ), labels AS (
  SELECT p.actor_id,p.team_id,p.player_name,t.team_name FROM farm_v2_terrace.board_player_team_scores_v1 p
  JOIN teams t USING(team_id)
  WHERE p.week=c.week AND p.player_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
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
  SELECT 1 FROM by_team p LEFT JOIN labels l USING(actor_id,team_id) WHERE l.actor_id IS NULL
  UNION ALL SELECT 1 FROM breaks p LEFT JOIN labels l USING(actor_id,team_id) WHERE l.actor_id IS NULL
  UNION ALL SELECT 1 FROM farm_v2_terrace.live_team_scores_v1 s LEFT JOIN teams t USING(team_id)
   WHERE s.week=c.week AND t.team_id IS NULL
 ), best_craft AS (
  SELECT DISTINCT ON(p.actor_id) p.actor_id,p.team_id,l.team_name,l.player_name,p.value FROM by_team p
  JOIN labels l USING(actor_id,team_id) ORDER BY p.actor_id,p.value DESC,p.team_id
 ), best_breach AS (
  SELECT DISTINCT ON(p.actor_id) p.actor_id,p.team_id,l.team_name,l.player_name,p.value FROM breaks p
  JOIN labels l USING(actor_id,team_id) ORDER BY p.actor_id,p.value DESC,p.team_id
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
END $board$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) TO farm_v2_runtime;
COMMIT;
