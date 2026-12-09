-- Add automatic farmer evidence without replacing the manual daily trigger.
-- No historical events, mission assignments, rewards, or inventories are changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $check$
BEGIN
 IF pg_catalog.to_regprocedure('public.farm_v2_activity_day_key(timestamptz)') IS NULL
 OR pg_catalog.to_regprocedure('public.farm_v2_record_activity_event(text,text,text,integer,integer)') IS NULL
 OR NOT EXISTS (
   SELECT 1 FROM pg_catalog.pg_trigger t
   WHERE t.tgrelid=pg_catalog.to_regclass('public.farm_v2_mutation')
   AND t.tgname='farm_v2_activity_completed' AND t.tgenabled IN ('O','A')
 )
 THEN RAISE EXCEPTION 'FARMER_ACTIVITY_REQUIRES_EXISTING_DAILY_ACTIVITY'; END IF;
END
$check$;

CREATE FUNCTION public.farm_v2_daily_farmer_completed_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE item record; occurred_at_ms bigint; today date := public.farm_v2_activity_day_key();
BEGIN
 IF NEW.action <> 'FARMER_SETTLE'
 OR NEW.transaction_state <> 'COMPLETED'
 OR public.farm_v2_activity_day_key(NEW.created_at) IS DISTINCT FROM today
 OR pg_catalog.jsonb_typeof(NEW.response->'farmerActivity') IS DISTINCT FROM 'array'
 THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' AND OLD.transaction_state = 'COMPLETED' THEN RETURN NEW; END IF;

 -- New receipts are bounded by the previous 24 hours of the trusted server
 -- settlement; the old aggregate-only journal does not prove individual events.
 IF pg_catalog.jsonb_array_length(NEW.response->'farmerActivity') > 100 THEN RETURN NEW; END IF;
 FOR item IN SELECT value, ordinality AS ord FROM pg_catalog.jsonb_array_elements(NEW.response->'farmerActivity') WITH ORDINALITY LOOP
   IF pg_catalog.jsonb_typeof(item.value) IS DISTINCT FROM 'object'
   OR COALESCE(item.value->>'event','') NOT IN ('plant','harvest')
   OR pg_catalog.jsonb_typeof(item.value->'species') IS DISTINCT FROM 'number'
   OR COALESCE(item.value->>'species','') !~ '^[1-6]$'
   OR pg_catalog.jsonb_typeof(item.value->'quantity') IS DISTINCT FROM 'number'
   OR COALESCE(item.value->>'quantity','') !~ '^[1-9][0-9]?$'
   OR pg_catalog.jsonb_typeof(item.value->'occurredAt') IS DISTINCT FROM 'number'
   OR COALESCE(item.value->>'occurredAt','') !~ '^[0-9]{1,13}$'
   THEN CONTINUE; END IF;
   IF (item.value->>'quantity')::integer > (ARRAY[20,10,6,4,3,1])[(item.value->>'species')::integer]
   THEN CONTINUE; END IF;

   occurred_at_ms := (item.value->>'occurredAt')::bigint;
   IF occurred_at_ms > EXTRACT(epoch FROM NEW.updated_at)*1000
   OR public.farm_v2_activity_day_key(pg_catalog.to_timestamp(occurred_at_ms/1000.0)) IS DISTINCT FROM today
   THEN CONTINUE; END IF;

   -- A '#' is not accepted in public mutation request IDs; the namespaced
   -- event identity cannot collide with existing manual activity events.
   PERFORM public.farm_v2_record_activity_event(
      NEW.user_id, '#farmer#'||NEW.request_id||'#'||item.ord::text,
      item.value->>'event', (item.value->>'quantity')::integer, (item.value->>'species')::integer);
 END LOOP;
 RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.farm_v2_daily_farmer_completed_mutation() FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TRIGGER farm_v2_daily_farmer_completed
 AFTER INSERT OR UPDATE OF transaction_state ON public.farm_v2_mutation
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_daily_farmer_completed_mutation();
COMMIT;
