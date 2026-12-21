-- Private, closed coordinator journal. No upstream mutation or runtime access.
BEGIN;
CREATE TABLE farm_v2_terrace.random_recovery_v1(
 operation_id uuid PRIMARY KEY, actor_id uuid NOT NULL,request_key text NOT NULL CHECK(request_key~'^[A-Za-z0-9._:-]{1,120}$'),
 week date NOT NULL,team_id uuid NOT NULL,captain_id uuid NOT NULL CHECK(captain_id<>actor_id),
 captain_seated_at timestamptz NOT NULL CHECK(isfinite(captain_seated_at)),
 state text NOT NULL DEFAULT 'prepared' CHECK(state IN
  ('prepared','farm_reserved','core_existing','core_created','release_required',
   'compensation_required','core_reverted','completed','released')),
 UNIQUE(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE UNIQUE INDEX random_recovery_one_pending_actor_v1 ON farm_v2_terrace.random_recovery_v1(actor_id)
 WHERE state NOT IN ('completed','released');
CREATE TABLE farm_v2_terrace.random_recovery_step_v1(
 operation_id uuid NOT NULL REFERENCES farm_v2_terrace.random_recovery_v1,
 step text NOT NULL,provider text NOT NULL CHECK(provider IN ('core','farm')),
 receipt_id text NOT NULL CHECK(receipt_id~'^[A-Za-z0-9._:-]{1,120}$'),confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(operation_id,step),UNIQUE(provider,receipt_id)
);
ALTER TABLE farm_v2_terrace.random_recovery_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_recovery_step_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_recovery_v1,farm_v2_terrace.random_recovery_step_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Only a future trusted worker that looks up durable, definitive provider
-- receipts may call this. Missing/timeout is never a refusal or compensation
-- receipt. Reservation is not membership and the journal does not grant a seat.
CREATE FUNCTION farm_v2_terrace.record_random_recovery_step_v1(
 p_operation uuid,p_step text,p_provider text,p_receipt text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $record$
DECLARE s text;next_state text; prior record;
BEGIN
 SELECT state INTO s FROM farm_v2_terrace.random_recovery_v1
  WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_RANDOM_UNKNOWN_OPERATION'; END IF;
 SELECT provider,receipt_id INTO prior FROM farm_v2_terrace.random_recovery_step_v1
  WHERE (operation_id,step)=(p_operation,p_step);
 IF FOUND THEN
  IF (prior.provider,prior.receipt_id) IS DISTINCT FROM (p_provider,p_receipt)
   THEN RAISE EXCEPTION 'TERRACE_RANDOM_RECEIPT_CONFLICT'; END IF;
  RETURN s;
 END IF;
 next_state:=CASE
  WHEN s='prepared' AND (p_step,p_provider)=('farm_reserve','farm') THEN 'farm_reserved'
  WHEN s='prepared' AND (p_step,p_provider)=('farm_refuse_reserve','farm') THEN 'released'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_existing','core') THEN 'core_existing'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_create','core') THEN 'core_created'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_refuse','core') THEN 'release_required'
  WHEN s IN ('core_existing','core_created') AND (p_step,p_provider)=('farm_admit','farm') THEN 'completed'
  WHEN s='core_existing' AND (p_step,p_provider)=('farm_refuse_admit','farm') THEN 'release_required'
  WHEN s='core_created' AND (p_step,p_provider)=('farm_refuse_admit','farm') THEN 'compensation_required'
  WHEN s='compensation_required' AND (p_step,p_provider)=('core_revert_created','core') THEN 'core_reverted'
  WHEN s IN ('release_required','core_reverted') AND (p_step,p_provider)=('farm_release','farm') THEN 'released'
 END;
 IF next_state IS NULL THEN RAISE EXCEPTION 'TERRACE_RANDOM_RECOVERY_ORDER'; END IF;
 INSERT INTO farm_v2_terrace.random_recovery_step_v1(operation_id,step,provider,receipt_id)
 VALUES(p_operation,p_step,p_provider,p_receipt);
 UPDATE farm_v2_terrace.random_recovery_v1 SET state=next_state WHERE operation_id=p_operation;
 RETURN next_state;
END $record$;
REVOKE ALL ON FUNCTION farm_v2_terrace.record_random_recovery_step_v1(uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Dispatch hints only: on restart, the same operation ID and provider
-- receipt must be used. The next step is not evidence of completion.
CREATE FUNCTION farm_v2_terrace.next_random_recovery_v1(p_operation uuid)
 RETURNS TABLE(provider text,action text,prerequisite_receipt text)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $next$
 SELECT (CASE WHEN r.state IN ('farm_reserved','compensation_required') THEN 'core' ELSE 'farm' END)::text,
  (CASE r.state
   WHEN 'prepared' THEN 'reserve'
   WHEN 'farm_reserved' THEN 'verify_and_add_friend'
   WHEN 'core_existing' THEN 'admit'
   WHEN 'core_created' THEN 'admit'
   WHEN 'compensation_required' THEN 'revert_created_friend'
   WHEN 'release_required' THEN 'release'
   WHEN 'core_reverted' THEN 'release'
  END)::text, s.receipt_id
 FROM farm_v2_terrace.random_recovery_v1 r
 LEFT JOIN farm_v2_terrace.random_recovery_step_v1 s ON s.operation_id=r.operation_id
 AND s.step=CASE r.state
  WHEN 'farm_reserved' THEN 'farm_reserve'
  WHEN 'core_existing' THEN 'core_existing'
  WHEN 'core_created' THEN 'core_create'
  WHEN 'compensation_required' THEN 'core_create'
  WHEN 'release_required' THEN 'farm_reserve'
  WHEN 'core_reverted' THEN 'farm_reserve' END
 WHERE r.operation_id=p_operation AND r.state NOT IN ('completed','released')
   AND (r.state='prepared' OR s.receipt_id IS NOT NULL);
$next$;
REVOKE ALL ON FUNCTION farm_v2_terrace.next_random_recovery_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
