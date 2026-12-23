-- Closed restoration of the three previously reviewed exact board reader increments.
-- Formal catalog confirmed these private tables/readers absent. No score rows,
-- identities, publication epochs, rewards or scheduler changes are inserted.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_boards_source_restore',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace.board_source_epochs_v1','farm_v2_terrace.board_team_scores_v1','farm_v2_terrace.board_player_team_scores_v1']) r WHERE to_regclass(r) IS NOT NULL)
 OR to_regprocedure('farm_v2_terrace.read_grid_boards_v1(uuid)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.read_grid_boards_before_seat_marks_v1(uuid)') IS NOT NULL
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace.live_team_scores_v1','farm_v2_terrace.live_actor_team_scores_v1','farm_v2_terrace.team_weeks_v1','farm_v2_terrace.team_seats_v1','farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.native_seat_mark_closures_v1']) r WHERE to_regclass(r) IS NULL)
 OR to_regprocedure('farm_v2_terrace.live_clock_v1(timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.week_clock_v1(timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_BOARD_RESTORE_WRONG_BASE'; END IF;
END $guard$;
-- deploy/farm-v2-api/migrations/terrace-grid-boards-v1-up.sql | SHA-256 210552ee8bc0a4ab76983ad653da61d21c511bd756ff679b3cba3334836ce7aa
-- Depends on terrace-grid-read-v1-up.sql (schema, role and Taipei week clock).
-- No publishing grants, test rows, rollout flag, rewards, or settlement.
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


-- deploy/farm-v2-api/migrations/terrace-grid-native-boards-v1-up.sql | SHA-256 e82a618390b9b50206f9875e18b3a05607c9cde0ee99161040ec7e0908e5d70f
-- Keep existing approved labels and read-only adapter. The native epoch is
-- only published by the owner after coverage review. No reward is sent here.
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


-- deploy/farm-v2-api/migrations/terrace-grid-seat-mark-boards-v1-up.sql | SHA-256 050365595568fc848ecb450993d6182eb98b278f5ea3a6e7cd0579d27bbe960c
-- Publication is explicit and forward-only by epoch. Other approved labels
-- and former source versions keep their already deployed query unchanged.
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


-- Keep the restored legacy and seat-mark sources private; the separately
-- reviewed native-only wrapper is the only new runtime entry. No partial
-- visibility: no grants from the original intermediate steps survive commit.
ALTER TABLE farm_v2_terrace.board_source_epochs_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.board_team_scores_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.board_player_team_scores_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.board_source_epochs_v1,farm_v2_terrace.board_team_scores_v1,farm_v2_terrace.board_player_team_scores_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_v1(uuid),farm_v2_terrace.read_grid_boards_before_seat_marks_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
