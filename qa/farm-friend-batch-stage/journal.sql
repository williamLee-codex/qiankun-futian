-- Staging journal rehearsal only. No game writes or Core permissions.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'farm_v2_friend_batch_stage'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR session_user <> 'postgres'
     OR current_setting('farm_v2.friend_batch_stage_install',true) IS DISTINCT FROM 'isolated'
  THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_STAGING_ONLY'; END IF;
END $guard$;
CREATE ROLE farm_friend_batch_stage_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE SCHEMA farm_friend_batch_stage;
REVOKE ALL ON SCHEMA farm_friend_batch_stage FROM PUBLIC;
CREATE TABLE farm_friend_batch_stage.batches (
  actor uuid NOT NULL, request_id uuid NOT NULL,
  plan jsonb NOT NULL, receipt jsonb,
  progress jsonb NOT NULL DEFAULT '{"successful":0,"skipped":0}',
  PRIMARY KEY(actor,request_id),
  CHECK ((plan->>'actorId'=actor::text AND plan->>'requestId'=request_id::text AND
    COALESCE(plan->>'kind','BORROW') IN ('ASSIST','BORROW') AND jsonb_typeof(plan->'targets')='array' AND
    jsonb_array_length(plan->'targets') BETWEEN
      (CASE WHEN plan->>'kind'='ASSIST' THEN 30 ELSE 50 END) AND 512) IS TRUE),
  CHECK ((jsonb_typeof(progress->'successful')='number' AND jsonb_typeof(progress->'skipped')='number' AND
    (progress->>'successful') ~ '^[0-9]{1,3}$' AND (progress->>'skipped') ~ '^[0-9]{1,3}$' AND
    (progress->>'successful')::int+(progress->>'skipped')::int <= jsonb_array_length(plan->'targets')) IS TRUE),
  CHECK (receipt IS NULL OR (receipt->>'status'='complete' AND receipt->'pending'='0'::jsonb AND
    jsonb_typeof(receipt->'successful')='number' AND jsonb_typeof(receipt->'skipped')='number' AND
    (receipt->>'successful') ~ '^[0-9]{1,3}$' AND (receipt->>'skipped') ~ '^[0-9]{1,3}$' AND
    (receipt->>'successful')::int+(receipt->>'skipped')::int=jsonb_array_length(plan->'targets')) IS TRUE)
);
ALTER TABLE farm_friend_batch_stage.batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_friend_batch_stage.batches FROM PUBLIC, farm_friend_batch_stage_writer;

-- The dedicated writer is a trusted service only. Actor GUC is a transaction
-- context binding, not a user credential; never expose this RPC via a public gateway.
CREATE FUNCTION farm_friend_batch_stage.apply(action text, who uuid, req uuid, payload jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
DECLARE
  entry farm_friend_batch_stage.batches%ROWTYPE;
  day_ms bigint;
  success int;
  skipped int;
  old_success int;
  old_skipped int;
BEGIN
  IF current_database() <> 'farm_v2_friend_batch_stage'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_STAGING_ONLY'; END IF;
  IF who IS NULL OR req IS NULL
     OR current_setting('farm_v2.friend_batch_actor',true) IS DISTINCT FROM who::text
  THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_SUBJECT_MISMATCH'; END IF;
  IF action IS NULL OR action NOT IN ('read','put','checkpoint','seal')
  THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_ACTION_INVALID'; END IF;
  -- Same UTC offset as startOfFarmDay (Taiwan 05:00 = 21:00 UTC).
  day_ms := (extract(epoch FROM (date_trunc('day',(statement_timestamp() AT TIME ZONE 'UTC') + interval '3 hours')
                           - interval '3 hours') AT TIME ZONE 'UTC')*1000)::bigint;
  IF action='read' THEN
    SELECT * INTO entry FROM farm_friend_batch_stage.batches WHERE actor=who AND request_id=req;
  ELSIF action='put' THEN
    IF (payload->'dayStart') IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
    INSERT INTO farm_friend_batch_stage.batches AS b(actor,request_id,plan) VALUES(who,req,payload)
      ON CONFLICT (actor,request_id) DO NOTHING;
    SELECT * INTO entry FROM farm_friend_batch_stage.batches WHERE actor=who AND request_id=req;
  ELSE
    SELECT * INTO entry FROM farm_friend_batch_stage.batches WHERE actor=who AND request_id=req FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_BORROW_ALL_JOURNAL'; END IF;
    IF entry.receipt IS NULL THEN
      success := (payload->>'successful')::int;
      skipped := (payload->>'skipped')::int;
      old_success := (entry.progress->>'successful')::int;
      old_skipped := (entry.progress->>'skipped')::int;
      IF action='checkpoint' THEN
        IF (entry.plan->'dayStart') IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
        IF NOT ((success=old_success+1 AND skipped=old_skipped) OR
                (success=old_success AND skipped=old_skipped+1)) IS TRUE
        THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
        UPDATE farm_friend_batch_stage.batches SET progress=payload WHERE actor=who AND request_id=req RETURNING * INTO entry;
      ELSE
        -- After a day rollover app-level readExpired may use committed children
        -- to bridge lost checkpoints; never issue new game writes from this RPC.
        IF NOT (success>=old_success AND skipped>=old_skipped) IS TRUE
        THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
        UPDATE farm_friend_batch_stage.batches SET receipt=payload WHERE actor=who AND request_id=req RETURNING * INTO entry;
      END IF;
    ELSIF action='checkpoint' THEN
      RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT';
    END IF;
  END IF;
  IF entry.actor IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('plan',entry.plan,'progress',entry.progress,'receipt',entry.receipt);
END $body$;
REVOKE ALL ON FUNCTION farm_friend_batch_stage.apply(text,uuid,uuid,jsonb) FROM PUBLIC;
GRANT USAGE ON SCHEMA farm_friend_batch_stage TO farm_friend_batch_stage_writer;
GRANT EXECUTE ON FUNCTION farm_friend_batch_stage.apply(text,uuid,uuid,jsonb) TO farm_friend_batch_stage_writer;
COMMIT;
