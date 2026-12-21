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
-- Review only. Use with the exact canonical task ledger, not the separate B10 event log.
DO $precondition$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
   WHERE t.tgrelid=to_regclass('public.farm_v2_mutation')
     AND t.tgname='farm_v2_task_completed' AND t.tgenabled IN ('O','A')
     AND md5(replace(p.prosrc,E'\r\n',E'\n'))='9724262620f006ce34ef39be689485ac'
 ) OR to_regclass('public.farm_v2_task_event') IS NULL
    OR to_regprocedure('public.farm_v2_task_completed_farmer()') IS NOT NULL
 THEN RAISE EXCEPTION 'FARMER_TASK_AUTHORITY_DRIFT'; END IF;
END $precondition$;

CREATE FUNCTION public.farm_v2_task_completed_farmer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $farmer$
BEGIN
 IF NEW.transaction_state IS DISTINCT FROM 'COMPLETED'
    OR NEW.action IS DISTINCT FROM 'FARMER_SETTLE'
    OR jsonb_typeof(NEW.response->'farmerActivity') IS DISTINCT FROM 'array'
 THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;

 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 SELECT DISTINCT NEW.user_id,'mutation',
   'farmer:v1:'||md5(jsonb_build_array(x->>'event',x->>'species',at_ms)::text),
   x->>'event',to_timestamp(at_ms / 1000.0)
 FROM jsonb_array_elements(NEW.response->'farmerActivity') e(x)
 CROSS JOIN LATERAL (
   SELECT CASE WHEN jsonb_typeof(x->'occurredAt')='number'
      AND x->>'occurredAt' ~ '^[1-9][0-9]{0,12}$' THEN (x->>'occurredAt')::bigint END AS at_ms
 ) n
 WHERE x->>'event' IN ('plant','harvest')
   AND jsonb_typeof(x->'species')='number' AND x->>'species' ~ '^[1-6]$'
   AND jsonb_typeof(x->'quantity')='number' AND x->>'quantity' ~ '^[1-9][0-9]{0,9}$'
   AND to_timestamp(at_ms / 1000.0) <= NEW.created_at
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $farmer$;
REVOKE ALL ON FUNCTION public.farm_v2_task_completed_farmer() FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TRIGGER farm_v2_task_completed_farmer AFTER INSERT OR UPDATE OF transaction_state
 ON public.farm_v2_mutation FOR EACH ROW EXECUTE FUNCTION public.farm_v2_task_completed_farmer();
DO $verify_new_trigger$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
   WHERE t.tgrelid=to_regclass('public.farm_v2_mutation') AND t.tgname='farm_v2_task_completed_farmer'
     AND t.tgenabled IN ('O','A') AND md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))='22036c023a360be49e9dfb0647d7f7fb'
 )
 OR has_function_privilege('farm_v2_runtime','public.farm_v2_task_completed_farmer()','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_task_completed_farmer()','EXECUTE')
 OR has_function_privilege('anon','public.farm_v2_task_completed_farmer()','EXECUTE')
 THEN RAISE EXCEPTION 'FARM_CANONICAL_FARMER_POSTCHECK'; END IF;
END $verify_new_trigger$;
COMMIT;
