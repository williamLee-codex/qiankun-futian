\set ON_ERROR_STOP on
BEGIN;
DO $assert$
BEGIN
 IF farm_v2_terrace.read_grid_boards_v1('00000000-0000-0000-0000-000000000001') IS NOT NULL THEN
  RAISE EXCEPTION 'no canonical score sources must not manufacture a board';
 END IF;
END;
$assert$;
INSERT INTO farm_v2_terrace.board_source_epochs_v1
 SELECT week,'test-source-only' FROM farm_v2_terrace.week_clock_v1(current_timestamp);
INSERT INTO farm_v2_terrace.board_team_scores_v1
 SELECT week,team::uuid,name,score FROM farm_v2_terrace.week_clock_v1(current_timestamp)
 CROSS JOIN (VALUES ('10000000-0000-0000-0000-000000000001','Original team',100),
                    ('10000000-0000-0000-0000-000000000002','Present team',200)) t(team,name,score);
INSERT INTO farm_v2_terrace.board_player_team_scores_v1
 SELECT week,team::uuid,actor::uuid,name,marks,breaks FROM farm_v2_terrace.week_clock_v1(current_timestamp)
 CROSS JOIN (VALUES
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','One',20,100),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','One',40,50),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','Two',40,80)) t(team,actor,name,marks,breaks);
SET LOCAL ROLE farm_v2_runtime;
DO $assert$
DECLARE b jsonb;
BEGIN
 b:=farm_v2_terrace.read_grid_boards_v1('00000000-0000-0000-0000-000000000001');
 IF b IS NULL OR b#>>'{harmony,0,team}' <> 'Present team' OR b#>>'{harmony,1,value}' <> '100'
 OR b#>>'{craft,0,value}' <> '40' OR b#>>'{craft,1,rank}' <> '1'
 OR b#>>'{craft,0,team}' <> 'Present team' OR b#>>'{breach,0,team}' <> 'Original team'
 OR b#>>'{breach,0,value}' <> '100' OR jsonb_array_length(b->'breach') <> 2 THEN
  RAISE EXCEPTION 'not best independent team or incorrect stable rank: %',b;
 END IF;
 IF has_table_privilege('farm_v2_terrace.board_team_scores_v1','SELECT')
  OR has_table_privilege('farm_v2_terrace.board_player_team_scores_v1','INSERT')
  OR has_function_privilege('anon','farm_v2_terrace.read_grid_boards_v1(uuid)','execute') THEN
  RAISE EXCEPTION 'overbroad board grants';
 END IF;
END;
$assert$;
ROLLBACK;
