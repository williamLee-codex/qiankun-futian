-- Keep existing approved labels and read-only adapter. The native epoch is
-- only published by the owner after coverage review. No reward is sent here.
BEGIN;
CREATE OR REPLACE FUNCTION farm_v2_terrace.read_grid_boards_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $boards$
 WITH epoch AS (
  SELECT e.week,e.canonical_source_version='native-terrace-counters-v1' AS native
  FROM farm_v2_terrace.board_source_epochs_v1 e JOIN farm_v2_terrace.week_clock_v1(current_timestamp) c USING(week)
  WHERE p_actor_id IS NOT NULL
 ), team_labels AS (
  SELECT t.*,e.native FROM farm_v2_terrace.board_team_scores_v1 t JOIN epoch e USING(week)
  WHERE t.team_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 ), person_labels AS (
  SELECT p.*,t.team_name,t.native FROM farm_v2_terrace.board_player_team_scores_v1 p JOIN team_labels t USING(week,team_id)
  WHERE p.player_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 ), incomplete AS (
  SELECT FROM farm_v2_terrace.live_team_scores_v1 a JOIN epoch e USING(week)
  LEFT JOIN team_labels l USING(week,team_id) WHERE e.native AND l.team_id IS NULL
  UNION ALL
  SELECT FROM farm_v2_terrace.live_actor_team_scores_v1 a JOIN epoch e USING(week)
  LEFT JOIN person_labels l USING(week,team_id,actor_id) WHERE e.native AND l.actor_id IS NULL
  UNION ALL
  SELECT FROM team_labels t WHERE t.native AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 w
   WHERE (w.week,w.team_id)=(t.week,t.team_id))
 ), teams AS (
  SELECT l.week,l.team_id,l.team_name,CASE WHEN l.native THEN coalesce(a.harmony,0) ELSE l.harmony END AS value
  FROM team_labels l LEFT JOIN farm_v2_terrace.live_team_scores_v1 a USING(week,team_id)
 ), people AS (
  SELECT l.actor_id,l.team_id,l.team_name,l.player_name,CASE WHEN l.native THEN a.marks ELSE l.marks END AS marks,
  CASE WHEN l.native THEN a.effective_base_breaks ELSE l.effective_base_breaks END AS breaks
  FROM person_labels l LEFT JOIN farm_v2_terrace.live_actor_team_scores_v1 a USING(week,team_id,actor_id)
  WHERE NOT l.native OR a.actor_id IS NOT NULL
 ), best_craft AS (
  SELECT DISTINCT ON(actor_id) actor_id,team_id,team_name,player_name,marks AS value FROM people
  ORDER BY actor_id,marks DESC,team_id
 ), best_breach AS (
  SELECT DISTINCT ON(actor_id) actor_id,team_id,team_name,player_name,breaks AS value FROM people
  ORDER BY actor_id,breaks DESC,team_id
 ), harmony AS (
  SELECT rank() OVER (ORDER BY value DESC) AS rank,* FROM teams
 ), craft AS (
  SELECT rank() OVER (ORDER BY value DESC) AS rank,* FROM best_craft
 ), breach AS (
  SELECT rank() OVER (ORDER BY value DESC) AS rank,* FROM best_breach
 )
 SELECT CASE WHEN EXISTS(SELECT 1 FROM incomplete) OR NOT EXISTS(SELECT 1 FROM teams) THEN NULL
 ELSE jsonb_build_object(
  'harmony',(SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',team_name,'team',team_name,'value',value) ORDER BY rank,team_id) FROM harmony),
  'craft',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM craft),'[]'),
  'breach',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM breach),'[]')
 ) END;
$boards$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) TO farm_v2_runtime;
COMMIT;
