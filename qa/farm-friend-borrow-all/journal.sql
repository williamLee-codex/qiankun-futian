-- Disposable native QA only. Do not install this schema on a hosted database.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'farm_v2_friend_one_click'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR current_setting('farm_v2.friend_borrow_all_qa',true) IS DISTINCT FROM 'disposable'
  THEN RAISE EXCEPTION 'FARM_BORROW_ALL_JOURNAL_DISPOSABLE_ONLY';
  END IF;
END $guard$;
CREATE SCHEMA farm_v2_borrow_all_qa;
REVOKE ALL ON SCHEMA farm_v2_borrow_all_qa FROM PUBLIC;
CREATE TABLE farm_v2_borrow_all_qa.batches(
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  plan jsonb NOT NULL,
  receipt jsonb,
  progress jsonb NOT NULL DEFAULT '{"successful":0,"skipped":0}'::jsonb,
  CHECK ((jsonb_typeof(progress)='object' AND
      (progress->>'successful') ~ '^[0-9]{1,3}$' AND (progress->>'skipped') ~ '^[0-9]{1,3}$' AND
      (progress->>'successful')::int + (progress->>'skipped')::int <= jsonb_array_length(plan->'targets')) IS TRUE),
  PRIMARY KEY(actor_id,request_id),
  CHECK ((jsonb_typeof(plan)='object' AND plan->>'actorId'=actor_id::text
      AND plan->>'requestId'=request_id::text
      AND jsonb_typeof(plan->'dayStart')='number'
      AND jsonb_typeof(plan->'targets')='array'
      AND jsonb_array_length(plan->'targets')<=512) IS TRUE),
  CHECK (receipt IS NULL OR (
      jsonb_typeof(receipt)='object' AND receipt->>'status'='complete'
      AND receipt->'pending'='0'::jsonb
      AND jsonb_typeof(receipt->'successful')='number' AND (receipt->>'successful') ~ '^[0-9]{1,3}$'
      AND jsonb_typeof(receipt->'skipped')='number' AND (receipt->>'skipped') ~ '^[0-9]{1,3}$'
      AND (receipt->>'successful')::int + (receipt->>'skipped')::int = jsonb_array_length(plan->'targets')
  ) IS TRUE)
);
REVOKE ALL ON farm_v2_borrow_all_qa.batches FROM PUBLIC;
ALTER TABLE farm_v2_borrow_all_qa.batches ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION farm_v2_borrow_all_qa.protect_batch() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $body$
BEGIN
 IF TG_OP='DELETE' OR OLD.actor_id IS DISTINCT FROM NEW.actor_id
    OR OLD.request_id IS DISTINCT FROM NEW.request_id OR OLD.plan IS DISTINCT FROM NEW.plan
    OR OLD.receipt IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_BORROW_ALL_JOURNAL_IMMUTABLE';
 END IF;
 IF NEW.receipt IS NULL THEN
   IF NOT (((NEW.progress->>'successful')::int-(OLD.progress->>'successful')::int=1 AND
            NEW.progress->'skipped'=OLD.progress->'skipped') OR
           ((NEW.progress->>'skipped')::int-(OLD.progress->>'skipped')::int=1 AND
            NEW.progress->'successful'=OLD.progress->'successful'))
   THEN RAISE EXCEPTION 'FARM_BORROW_ALL_JOURNAL_IMMUTABLE'; END IF;
 ELSIF NEW.progress IS DISTINCT FROM OLD.progress THEN
   RAISE EXCEPTION 'FARM_BORROW_ALL_JOURNAL_IMMUTABLE';
 END IF;
 RETURN NEW;
END $body$;
CREATE TRIGGER protect_batch BEFORE UPDATE OR DELETE ON farm_v2_borrow_all_qa.batches
  FOR EACH ROW EXECUTE FUNCTION farm_v2_borrow_all_qa.protect_batch();
REVOKE ALL ON FUNCTION farm_v2_borrow_all_qa.protect_batch() FROM PUBLIC;
COMMIT;
