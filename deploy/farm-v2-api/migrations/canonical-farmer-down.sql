BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';
DO $release_scope$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres'
  OR (SELECT system_identifier::text FROM pg_catalog.pg_control_system()) IS DISTINCT FROM '7656985631720456337'
 THEN RAISE EXCEPTION 'FARM_CANONICAL_FARMER_WRONG_PRODUCTION'; END IF;
 IF to_regprocedure('farm_v2_rewards.b10_farmer_qa_exact_snapshot()') IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_CANONICAL_FARMER_TEST_HELPER_PRESENT'; END IF;
END $release_scope$;
-- Roll back only this trigger; existing earned task events and native trigger remain.
DO $check_before_rollback$
BEGIN
 IF NOT EXISTS (
 SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
 WHERE t.tgrelid=to_regclass('public.farm_v2_mutation') AND t.tgname='farm_v2_task_completed_farmer'
 AND p.oid=to_regprocedure('public.farm_v2_task_completed_farmer()')
 AND md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))='22036c023a360be49e9dfb0647d7f7fb'
 ) THEN RAISE EXCEPTION 'FARM_CANONICAL_FARMER_ROLLBACK_DRIFT'; END IF;
END $check_before_rollback$;
DROP TRIGGER farm_v2_task_completed_farmer ON public.farm_v2_mutation;
DROP FUNCTION public.farm_v2_task_completed_farmer();
COMMIT;
