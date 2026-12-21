-- Review-only patch. The acceptance runner encloses it in the designated Neon transaction.
DO $precondition$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
   WHERE t.tgrelid=to_regclass('public.farm_v2_mutation')
     AND t.tgname='farm_v2_task_completed' AND t.tgenabled IN ('O','A')
     AND md5(replace(p.prosrc,E'\r\n',E'\n'))='9724262620f006ce34ef39be689485ac'
 ) OR to_regclass('public.farm_v2_task_event') IS NULL
    OR to_regprocedure('public.farm_v2_task_completed_quick()') IS NOT NULL
 THEN RAISE EXCEPTION 'QUICK_TASK_AUTHORITY_DRIFT'; END IF;
END $precondition$;

CREATE FUNCTION public.farm_v2_task_completed_quick() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $quick$
BEGIN
 IF NEW.transaction_state IS DISTINCT FROM 'COMPLETED'
    OR NEW.action !~ '^QUICK:(harvest|sow|harvest-sow|smart):'
    OR jsonb_typeof(NEW.response) IS DISTINCT FROM 'object'
 THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 SELECT DISTINCT NEW.user_id,'mutation',
   'quick:v1:'||md5(jsonb_build_array(NEW.request_id,part.task,land.value)::text),
   part.task,NEW.created_at
 FROM (VALUES ('plant',NEW.response->'sown'),('harvest',NEW.response->'harvested')) part(task,lands)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(part.lands)='array'
      THEN part.lands ELSE '[]'::jsonb END) land(value)
 WHERE jsonb_typeof(land.value)='number' AND land.value::text ~ '^[1-6]$'
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $quick$;
REVOKE ALL ON FUNCTION public.farm_v2_task_completed_quick() FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TRIGGER farm_v2_task_completed_quick AFTER INSERT OR UPDATE OF transaction_state
 ON public.farm_v2_mutation FOR EACH ROW EXECUTE FUNCTION public.farm_v2_task_completed_quick();
