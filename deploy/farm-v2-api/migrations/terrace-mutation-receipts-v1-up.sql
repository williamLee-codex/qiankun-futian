-- Private foundation. Caller owns one native transaction:
-- check receipt -> on miss verify live team/week/layer and mutate -> record last.
-- Pass the original intended team/week/layer into the receipt check, even when
-- that historical scope is stale now. Returning a receipt skips all writes.
BEGIN;
CREATE TABLE farm_v2_terrace.mutation_receipts_v1 (
  actor_id uuid NOT NULL,
  request_key text NOT NULL CHECK (request_key ~ '^[A-Za-z0-9._:-]{1,120}$'),
  team_id uuid NOT NULL,
  week date NOT NULL CHECK (extract(isodow from week)=1),
  layer smallint NOT NULL CHECK (layer BETWEEN 1 AND 13),
  operation text NOT NULL CHECK (operation IN ('tap','talisman','damage','gonggong','event')),
  parameters jsonb NOT NULL CHECK (jsonb_typeof(parameters)='object' AND octet_length(parameters::text)<=8192),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt)='object' AND octet_length(receipt::text)<=65536),
  completed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (actor_id,request_key)
);
ALTER TABLE farm_v2_terrace.mutation_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.mutation_receipts_v1 FROM PUBLIC, anon, authenticated, farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.find_mutation_receipt_v1(
  p_actor_id uuid, p_request_key text, p_team_id uuid, p_week date, p_layer integer,
  p_operation text, p_parameters jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog
AS $body$
DECLARE previous farm_v2_terrace.mutation_receipts_v1%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_team_id IS NULL OR p_request_key IS NULL
     OR p_request_key !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
     OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
     OR p_operation IS NULL OR p_operation NOT IN ('tap','talisman','damage','gonggong','event')
     OR jsonb_typeof(p_parameters) IS DISTINCT FROM 'object'
     OR octet_length(p_parameters::text)>8192
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_INVALID' USING ERRCODE='22023'; END IF;
  -- Lock the exact actor/request identity before querying, not the expected
  -- team or current week. Volatile/read-committed queries see a prior commit
  -- after waiting on a contender; a stale repeatable snapshot is refused.
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_READ_COMMITTED_REQUIRED' USING ERRCODE='25001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'farm-v2-terrace-receipt-v1:' || p_actor_id::text || ':' || p_request_key,0));
  SELECT * INTO previous FROM farm_v2_terrace.mutation_receipts_v1
  WHERE actor_id=p_actor_id AND request_key=p_request_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (previous.team_id,previous.week,previous.layer,previous.operation,previous.parameters)
     IS DISTINCT FROM (p_team_id,p_week,p_layer,p_operation,p_parameters)
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN previous.receipt;
END;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)
FROM PUBLIC, anon, authenticated, farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.complete_mutation_receipt_v1(
  p_actor_id uuid, p_request_key text, p_team_id uuid, p_week date, p_layer integer,
  p_operation text, p_parameters jsonb, p_receipt jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog
AS $body$
BEGIN
  IF jsonb_typeof(p_receipt) IS DISTINCT FROM 'object' OR octet_length(p_receipt::text)>65536
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_INVALID' USING ERRCODE='22023'; END IF;
  -- A writer that accidentally completes twice must fail and roll back its
  -- writes; an intentional replay uses find_mutation_receipt_v1 instead.
  IF farm_v2_terrace.find_mutation_receipt_v1(p_actor_id,p_request_key,p_team_id,p_week,p_layer,p_operation,p_parameters) IS NOT NULL
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_ALREADY_COMPLETED' USING ERRCODE='23505'; END IF;
  INSERT INTO farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt)
  VALUES(p_actor_id,p_request_key,p_team_id,p_week,p_layer,p_operation,p_parameters,p_receipt);
  RETURN p_receipt;
END;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.complete_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb,jsonb)
FROM PUBLIC, anon, authenticated, farm_v2_runtime;
COMMIT;