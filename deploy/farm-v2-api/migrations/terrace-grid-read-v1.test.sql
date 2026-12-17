-- Disposable local service fixture only, after terrace-grid-read-v1-up.sql.
BEGIN;
DO $test$
DECLARE fixture jsonb;
BEGIN
  ASSERT (SELECT week=date '2026-12-07' AND NOT weekly_closed
    FROM farm_v2_terrace.week_clock_v1('2026-12-14 04:59:59+08'));
  ASSERT (SELECT week=date '2026-12-14' AND weekly_closed
    FROM farm_v2_terrace.week_clock_v1('2026-12-14 05:00:00+08'));
  ASSERT (SELECT week=date '2026-12-14' AND NOT weekly_closed
    FROM farm_v2_terrace.week_clock_v1('2026-12-14 08:00:00+08'));
  ASSERT (SELECT NOT weekly_closed
    FROM farm_v2_terrace.week_clock_v1('2026-12-15 05:00:00+08'));
  ASSERT NOT has_function_privilege('anon','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE');
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.grid_read_model_v1','INSERT');
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.grid_read_model_v1','SELECT');
  SELECT jsonb_build_object('slots',jsonb_agg(jsonb_build_object('slot',n))) INTO fixture FROM generate_series(1,120) s(n);
  INSERT INTO farm_v2_terrace.grid_read_model_v1
  SELECT '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201', week, 12, false,true,fixture
  FROM farm_v2_terrace.week_clock_v1(current_timestamp) WHERE NOT weekly_closed;
  IF EXISTS (SELECT 1 FROM farm_v2_terrace.week_clock_v1(current_timestamp) WHERE weekly_closed) THEN
    RAISE EXCEPTION 'Run the current-week row test outside Monday Taiwan 05:00-08:00; clock assertions above are deterministic';
  END IF;
END
$test$;
SET LOCAL ROLE farm_v2_runtime;
DO $test$
DECLARE r jsonb;
BEGIN
  r:=farm_v2_terrace.read_grid_v1('00000000-0000-4000-8000-000000000101');
  ASSERT r->>'teamId'='00000000-0000-4000-8000-000000000201';
  ASSERT r->>'layer'='12' AND r->'slots'->119->>'slot'='120';
  ASSERT farm_v2_terrace.read_grid_v1('00000000-0000-4000-8000-000000000102')->>'status'='not_member';
END
$test$;
RESET ROLE;
INSERT INTO farm_v2_terrace.grid_read_model_v1
SELECT actor_id,'00000000-0000-4000-8000-000000000202',week,layer,false,true,snapshot
FROM farm_v2_terrace.grid_read_model_v1;
SET LOCAL ROLE farm_v2_runtime;
DO $test$
BEGIN
  ASSERT farm_v2_terrace.read_grid_v1('00000000-0000-4000-8000-000000000101')->>'status'='team_selection_required';
END
$test$;
RESET ROLE;
UPDATE farm_v2_terrace.grid_read_model_v1 SET is_selected=true WHERE team_id='00000000-0000-4000-8000-000000000202';
SET LOCAL ROLE farm_v2_runtime;
DO $test$
BEGIN
  ASSERT farm_v2_terrace.read_grid_v1('00000000-0000-4000-8000-000000000101')->>'teamId'='00000000-0000-4000-8000-000000000202';
END
$test$;
ROLLBACK;
SELECT 'TERRACE_GRID_READ_V1_NATIVE_PASS' AS result;