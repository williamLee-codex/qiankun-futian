-- Depends on terrace-grid-read-v1-up.sql (schema, role and Taipei week clock).
-- No publishing grants, test rows, rollout flag, rewards, or settlement.
BEGIN;
CREATE TABLE farm_v2_terrace.board_source_epochs_v1 (
  week date PRIMARY KEY CHECK (extract(isodow FROM week)=1),
  canonical_source_version text NOT NULL CHECK (length(btrim(canonical_source_version)) BETWEEN 1 AND 120)
);
CREATE TABLE farm_v2_terrace.board_team_scores_v1 (
  week date NOT NULL REFERENCES farm_v2_terrace.board_source_epochs_v1,
  team_id uuid NOT NULL,
  team_name text NOT NULL CHECK (length(btrim(team_name)) BETWEEN 1 AND 120),
  harmony bigint NOT NULL CHECK (harmony BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (week,team_id)
);
CREATE TABLE farm_v2_terrace.board_player_team_scores_v1 (
  week date NOT NULL,
  team_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  player_name text NOT NULL CHECK (length(btrim(player_name)) BETWEEN 1 AND 120),
  marks bigint NOT NULL CHECK (marks BETWEEN 0 AND 9007199254740991),
  effective_base_breaks bigint NOT NULL CHECK (effective_base_breaks BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (week,actor_id,team_id),
  FOREIGN KEY (week,team_id) REFERENCES farm_v2_terrace.board_team_scores_v1
);
REVOKE ALL ON TABLE farm_v2_terrace.board_source_epochs_v1,farm_v2_terrace.board_team_scores_v1,
  farm_v2_terrace.board_player_team_scores_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

-- Publish the marker and canonical source rows atomically only after the
-- authoritative ledger proves coverage. Never populate from the HUD/fixture.
CREATE FUNCTION farm_v2_terrace.read_grid_boards_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $boards$
  WITH cycle AS (
    SELECT week FROM farm_v2_terrace.week_clock_v1(current_timestamp)
  ), teams AS (
    SELECT t.* FROM farm_v2_terrace.board_team_scores_v1 t
      JOIN cycle USING (week) JOIN farm_v2_terrace.board_source_epochs_v1 v USING (week)
    WHERE p_actor_id IS NOT NULL
  ), people AS (
    SELECT p.*,t.team_name FROM farm_v2_terrace.board_player_team_scores_v1 p JOIN teams t USING (week,team_id)
  ), best_craft AS (
    SELECT DISTINCT ON (actor_id) actor_id,team_id,team_name,player_name,marks AS value
    FROM people ORDER BY actor_id,marks DESC,team_id
  ), best_breach AS (
    SELECT DISTINCT ON (actor_id) actor_id,team_id,team_name,player_name,effective_base_breaks AS value
    FROM people ORDER BY actor_id,effective_base_breaks DESC,team_id
  ), harmony AS (
    SELECT rank() OVER (ORDER BY harmony DESC) AS rank,team_id,team_name,'' AS player_name,harmony AS value FROM teams
  ), craft AS (
    SELECT rank() OVER (ORDER BY value DESC) AS rank,* FROM best_craft
  ), breach AS (
    SELECT rank() OVER (ORDER BY value DESC) AS rank,* FROM best_breach
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM teams) THEN NULL ELSE jsonb_build_object(
    'harmony',(SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',team_name,'team',team_name,'value',value) ORDER BY rank,team_id) FROM harmony),
    'craft',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM craft),'[]'::jsonb),
    'breach',coalesce((SELECT jsonb_agg(jsonb_build_object('rank',rank,'player',player_name,'team',team_name,'value',value) ORDER BY rank,actor_id) FROM breach),'[]'::jsonb)
  ) END;
$boards$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid) TO farm_v2_runtime;
COMMIT;
