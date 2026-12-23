-- REVIEW ONLY: existing native auto authority, leave its run gate closed.
BEGIN;

DO $auto_install_guard$
DECLARE owner_oid oid;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF to_regprocedure('public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)') IS NULL
 OR to_regprocedure('public.farm_v2_effective_paid_crystals(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)') IS NULL
 OR to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)') IS NULL
 OR to_regclass('public.core_wallets') IS NULL OR to_regclass('public.core_wallet_ledger') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
 OR to_regclass('farm_v2_terrace.auto_hunt_run_control_v1') IS NOT NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.invoke_scheduled_auto_hunts_v1()') IS NOT NULL
 THEN RAISE EXCEPTION 'AUTO_NATIVE_INSTALL_PRECONDITION_MISSING'; END IF;
END $auto_install_guard$;


-- Exact source: 0017_farm_v2_terrace_auto_hunt_purchase
-- Owner-only purchase candidate. Do not install or expose as a runtime endpoint.

DO $gate$
BEGIN
 IF to_regprocedure('public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'AUTO_HUNT_CENTRAL_SPEND_NOT_READY'; END IF;
END $gate$;
CREATE TABLE farm_v2_terrace.auto_hunt_entitlement_v1 (
 actor_id uuid PRIMARY KEY,
 crystal_transaction_id uuid NOT NULL UNIQUE REFERENCES public.core_wallet_ledger(id),
 acquired_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE farm_v2_terrace.auto_hunt_entitlement_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.auto_hunt_entitlement_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.purchase_auto_hunt_entitlement_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $buy$
DECLARE
 saved uuid; receipt jsonb; tx jsonb; wallet_state text;
 reason constant text := 'farm_terrace_auto_hunt_purchase';
 purchase_key constant text := 'farm-v2:terrace:auto-hunt:v1';
BEGIN
 IF p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid_actor'); END IF;
 -- Same owner lock as existing Farm wallet writers. Stable product key survives retries.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_actor::text,0));
 SELECT crystal_transaction_id INTO saved
 FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor;
 IF FOUND THEN RETURN jsonb_build_object('status','already_owned','transactionId',saved); END IF;
 SELECT status INTO wallet_state FROM public.core_wallets WHERE owner_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','insufficient_funds'); END IF;
 IF wallet_state IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('status','wallet_not_active'); END IF;
 receipt:=public.core_wallet_spend_crystals(p_actor,49,purchase_key,reason,'terrace-auto-hunt-v1',reason);
 IF receipt->>'result_status' IN ('insufficient_funds','wallet_not_active') THEN
   RETURN jsonb_build_object('status',receipt->>'result_status');
 END IF;
 tx:=receipt->'transaction';
 -- Do not grant from a duplicate lacking the entitlement row: there is no partial commit.
 IF receipt->>'result_status' IS DISTINCT FROM 'created'
 OR tx->>'owner_id' IS DISTINCT FROM p_actor::text
 OR tx->>'amount' IS DISTINCT FROM '49' OR tx->>'currency' IS DISTINCT FROM 'crystal'
 OR tx->>'direction' IS DISTINCT FROM 'debit' OR tx->>'reason' IS DISTINCT FROM reason
 OR tx->>'reference_type' IS DISTINCT FROM reason OR tx->>'reference_id' IS DISTINCT FROM 'terrace-auto-hunt-v1'
 OR tx->>'idempotency_key' IS DISTINCT FROM purchase_key OR tx->>'reversal_of' IS NOT NULL
 OR COALESCE((tx->>'free_crystal_amount')::integer,-1) NOT BETWEEN 0 AND 49
 OR COALESCE((tx->>'paid_crystal_amount')::integer,-1) NOT BETWEEN 0 AND 49
 OR ((tx->>'free_crystal_amount')::integer+(tx->>'paid_crystal_amount')::integer) IS DISTINCT FROM 49
 THEN RAISE EXCEPTION 'AUTO_HUNT_CENTRAL_RECEIPT_UNCONFIRMED'; END IF;
 saved:=(tx->>'id')::uuid;
 INSERT INTO farm_v2_terrace.auto_hunt_entitlement_v1(actor_id,crystal_transaction_id) VALUES(p_actor,saved);
 RETURN jsonb_build_object('status','purchased','transactionId',saved);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: 0019_farm_v2_terrace_native_auto_hunt_opt_in
-- Native per-seat opt-in for paid auto hunt. This does not schedule or settle strikes.

DO $gate$
BEGIN
 IF to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_OPT_IN_AUTHORITY_REQUIRED'; END IF;
END $gate$;
CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.auto_hunt_run_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hunt_run_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1 (
 week date NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
 seated_at timestamptz NOT NULL CHECK(isfinite(seated_at)),
 enabled boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
 PRIMARY KEY(week,team_id,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.auto_hunt_opt_in_receipt_v1 (
 actor_id uuid NOT NULL, request_id text NOT NULL, week date NOT NULL, team_id uuid NOT NULL,
 seated_at timestamptz NOT NULL, enabled boolean NOT NULL, revision int NOT NULL,
 PRIMARY KEY(actor_id,request_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hunt_opt_in_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hunt_team_opt_in_v1,farm_v2_terrace.auto_hunt_opt_in_receipt_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,
 p_seated_at timestamptz,p_enable boolean,p_expected_revision int
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $app$
DECLARE r farm_v2_terrace.auto_hunt_opt_in_receipt_v1%ROWTYPE; cur int; t timestamptz;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) OR p_enable IS NULL
 OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/auto','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO r FROM farm_v2_terrace.auto_hunt_opt_in_receipt_v1 WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF (r.week,r.team_id,r.seated_at,r.enabled,r.revision)
  IS DISTINCT FROM (p_week,p_team,p_seated_at,p_enable,p_expected_revision+1)
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','ok','enabled',r.enabled,'revision',r.revision,'replayed',true);
 END IF;
 -- Same team lock used by the native strike, so a future worker must check
 -- opt-in behind this lock before consuming any quota.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 t:=clock_timestamp();
 IF p_enable AND (p_seated_at>t OR NOT EXISTS (
   SELECT FROM farm_v2_terrace.week_clock_v1(t) c WHERE c.week=p_week AND NOT c.weekly_closed))
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 -- Disabling is always permitted for the same seat tenure, independent
 -- of availability of the purchase authority or the scheduling window.
 IF p_enable THEN
  PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
  PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 e WHERE e.actor_id=p_actor FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 END IF;
 SELECT revision INTO cur FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,p_seated_at);
 IF coalesce(cur,0)<>p_expected_revision THEN RETURN jsonb_build_object('status','revision_conflict'); END IF;
 INSERT INTO farm_v2_terrace.auto_hunt_team_opt_in_v1 VALUES(p_week,p_team,p_actor,p_seated_at,p_enable,p_expected_revision+1)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE SET
 seated_at=excluded.seated_at,enabled=excluded.enabled,revision=excluded.revision;
 INSERT INTO farm_v2_terrace.auto_hunt_opt_in_receipt_v1 VALUES
 (p_actor,p_request,p_week,p_team,p_seated_at,p_enable,p_expected_revision+1);
 RETURN jsonb_build_object('status','ok','enabled',p_enable,'revision',p_expected_revision+1);
END $app$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: 0020_farm_v2_terrace_auto_hunt_purchase_authority
-- Authenticated purchase wrapper for the permanent 49-crystal product.
-- Runtime cannot call raw spend or the owner-only product transaction directly.

DO $gate$
BEGIN
 IF to_regprocedure('farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_run_control_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_PURCHASE_AUTHORITY_REQUIRED'; END IF;
END $gate$;
CREATE FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(p_actor uuid,p_attempt uuid,p_request text)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $buy$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a
 WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
 (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/auto-hunt/purchase','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 RETURN farm_v2_terrace.purchase_auto_hunt_entitlement_v1(p_actor);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(uuid,uuid,text) TO farm_v2_runtime;


-- Exact source: @owner-clock
-- Owner-only building block. No grants, runner, writes, entitlement or retry policy.
-- This only reports the canonical day and scheduled instant. Reached is not authorization.
-- A future writer must bind its expected day to this day before claiming any receipt.
CREATE FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(p_at timestamptz)
RETURNS TABLE(week date, day date, scheduled_at timestamptz, reached boolean)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $clock$
 SELECT c.week,c.day,s.at,
   NOT c.weekly_closed AND p_at >= s.at
 FROM farm_v2_terrace.live_clock_v1(CASE WHEN isfinite(p_at) THEN p_at END) c
 CROSS JOIN LATERAL (
   SELECT (c.day + CASE WHEN extract(isodow FROM c.day)=1 THEN time '08:00' ELSE time '05:00' END)
      AT TIME ZONE 'Asia/Taipei' AS at
 ) s
 WHERE isfinite(p_at);
$clock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz) FROM PUBLIC,anon,authenticated,farm_v2_runtime;

REVOKE ALL ON FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz) FROM service_role;


-- Exact source: terrace-native-auto-paid-qualification
-- Private scheduled-only paid-qualification source. Does not admit a daily job,
-- debit watermarks, manufacture a manual Core permit, or modify user state.

CREATE FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date,p_seated_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $paid$
DECLARE c record; q bigint; atime timestamptz;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- Same team/seat ordering as set_native_auto_hunt_opt_in_v1. A concurrent
 -- opt-out finishes first or waits; its next transaction sees the change.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','disabled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 -- Core paid writers may take their actor lock in the opposite order. Never
 -- wait while holding the team lock; a busy key is a clean retry boundary.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-paid:'||p_actor::text,0))
 THEN RETURN jsonb_build_object('status','paid_authority_busy'); END IF;
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week IS DISTINCT FROM p_week OR c.day IS DISTINCT FROM p_day OR c.weekly_closed OR p_seated_at>atime
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF public.farm_v2_identity_active(p_actor) IS DISTINCT FROM true
 OR NOT EXISTS(SELECT FROM core.users u WHERE u.auth_user_id=p_actor AND u.status='active' AND u.deleted_at IS NULL)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 q:=public.farm_v2_effective_paid_crystals(p_actor);
 IF q IS NULL OR q NOT BETWEEN 0 AND 2147483647 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 RETURN jsonb_build_object('status','ok','qualification',q);
END $paid$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(uuid,uuid,date,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-only-primary-batch
-- Exact native auto-only extraction from 8eaba8e7/970e5385. Manual control and
-- manual RPC already exist in d732ec3a closed native bundle; never reinstall them.
-- Formal increment: existing manual control stays enabled; only auto remains closed.

DO $guard$
BEGIN
 IF to_regprocedure('farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz)') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_team_opt_in_v1') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)
 THEN RAISE EXCEPTION 'TERRACE_AUTO_ONLY_CLOSED_NATIVE_BASE_REQUIRED'; END IF;
END $guard$;

CREATE TABLE farm_v2_terrace.auto_hunt_native_tap_batches_v1 (
 week date NOT NULL,day date NOT NULL,team_id uuid NOT NULL,actor_id uuid NOT NULL,
 receipts jsonb NOT NULL CHECK(jsonb_typeof(receipts)='array'),
 PRIMARY KEY(week,day,team_id,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.auto_hunt_native_tap_batches_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hunt_native_tap_batches_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_paid_auto_tap_batch_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $auto$
DECLARE d record; seat record; prior jsonb; hits jsonb:='[]'; out jsonb; layer_ smallint; left_ integer; i integer;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR NOT isfinite(p_week) OR NOT isfinite(p_day) OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 -- Team serialization covers runs and player opt-out before any debit.
 -- Manual callers cannot use the private automatic receipt key prefix.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT receipts INTO prior FROM farm_v2_terrace.auto_hunt_native_tap_batches_v1
 WHERE (week,day,team_id,actor_id)=(p_week,p_day,p_team,p_actor);
 IF FOUND THEN RETURN jsonb_build_object('status','replayed','receipts',prior); END IF;
 SELECT * INTO d FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
 IF (d.week,d.day) IS DISTINCT FROM (p_week,p_day) OR d.reached IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','disabled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 SELECT seat_no,seated_at INTO seat FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_team_opt_in_v1 o WHERE
 (o.week,o.team_id,o.actor_id,o.seated_at)=(p_week,p_team,p_actor,seat.seated_at) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 SELECT 3-coalesce((SELECT mark_taps FROM farm_v2_terrace.live_seat_day_v1
  WHERE (week,team_id,seat_no,day)=(p_week,p_team,seat.seat_no,p_day)),0) INTO left_;
 IF left_ NOT BETWEEN 0 AND 3 THEN RAISE EXCEPTION 'TERRACE_AUTO_CANONICAL_QUOTA_INVALID'; END IF;
 FOR i IN 1..left_ LOOP
  SELECT min(layer_no) INTO layer_ FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0 AND layer_no BETWEEN 1 AND 12;
  EXIT WHEN layer_ IS NULL;
  SELECT * INTO d FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
  IF (d.week,d.day) IS DISTINCT FROM (p_week,p_day) OR d.reached IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'TERRACE_AUTO_CLOCK_CHANGED'; END IF;
  out:=farm_v2_terrace.commit_private_primary_tap_v1(p_actor,
    format('auto-hunt:v1:%s:%s:%s',p_team,to_char(p_day,'YYYY-MM-DD'),i),
    p_team,p_week,layer_,NULL,true);
  IF out->>'status' IS DISTINCT FROM 'ok' OR out->>'kind' IS DISTINCT FROM 'mark' OR NOT EXISTS (
    SELECT FROM farm_v2_terrace.live_seat_day_v1 q WHERE
    (q.week,q.team_id,q.seat_no,q.day,q.mark_taps)=(p_week,p_team,seat.seat_no,p_day,3-left_+i)
  ) THEN RAISE EXCEPTION 'TERRACE_AUTO_PRIMARY_UNCONFIRMED'; END IF;
  hits:=hits||jsonb_build_array(out);
 END LOOP;
 INSERT INTO farm_v2_terrace.auto_hunt_native_tap_batches_v1 VALUES(p_week,p_day,p_team,p_actor,hits);
 RETURN jsonb_build_object('status','taps_settled','receipts',hits);
END $auto$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_paid_auto_tap_batch_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-pending-taps
-- Read-only TAP work remaining; this does not imply completion of other daily interactions.
-- Owner-only due discovery. No claims, writes, grants or cron activation.
-- Worker must revalidate day, control, active identity, paid entitlement,
-- current seat tenure and opt-in under the native team/seat locks at execution.
CREATE FUNCTION farm_v2_terrace.read_due_native_auto_pending_taps_v1(
 p_at timestamptz,p_after_team uuid DEFAULT NULL,p_after_actor uuid DEFAULT NULL,p_limit integer DEFAULT 32
) RETURNS TABLE(week date,day date,team_id uuid,actor_id uuid,seated_at timestamptz,opt_in_revision int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $read$
 SELECT c.week,c.day,o.team_id,o.actor_id,o.seated_at,o.revision
 FROM farm_v2_terrace.auto_hunt_daily_clock_v1(p_at) c
 JOIN farm_v2_terrace.auto_hunt_run_control_v1 ctl ON ctl.singleton AND ctl.enabled
 JOIN farm_v2_terrace.auto_hunt_team_opt_in_v1 o ON o.week=c.week AND o.enabled
 JOIN farm_v2_terrace.team_seats_v1 s
  ON (s.week,s.team_id,s.occupant_id,s.seated_at)=(o.week,o.team_id,o.actor_id,o.seated_at)
 JOIN farm_v2_terrace.auto_hunt_entitlement_v1 e
  ON e.actor_id=o.actor_id AND e.acquired_at<=p_at
 WHERE c.reached AND c.day=(p_at AT TIME ZONE 'Asia/Taipei')::date AND o.seated_at<=p_at AND public.farm_v2_identity_active(o.actor_id) IS TRUE
   AND NOT EXISTS (SELECT FROM farm_v2_terrace.auto_hunt_native_tap_batches_v1 b
     WHERE (b.week,b.day,b.team_id,b.actor_id)=(c.week,c.day,o.team_id,o.actor_id))
   AND ((p_after_team IS NULL AND p_after_actor IS NULL) OR
        (p_after_team IS NOT NULL AND p_after_actor IS NOT NULL AND (o.team_id,o.actor_id)>(p_after_team,p_after_actor)))
   AND p_limit BETWEEN 1 AND 64
 ORDER BY o.team_id,o.actor_id
 LIMIT CASE WHEN p_limit BETWEEN 1 AND 64 THEN p_limit ELSE 0 END;
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_due_native_auto_pending_taps_v1(timestamptz,uuid,uuid,integer)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-interaction-plan-gate
-- Closed Auto Hunt plan boundary: approved equal-weight sampling without replacement
-- per actor/team/day. Only an exhausted allowance returns an empty plan.

CREATE FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS text[] LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $plan$
DECLARE c record; team_used bigint; all_used bigint; remaining_count integer; plan_ text[];
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
    OR NOT isfinite(p_week) OR NOT isfinite(p_day)
 THEN RETURN NULL; END IF;
 SELECT * INTO STRICT c FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
 IF c.reached IS DISTINCT FROM true OR
    (c.week,c.day) IS DISTINCT FROM (p_week,p_day) THEN RETURN NULL; END IF;
 -- Follow the native writer's exact actor/week serialization. The caller
 -- already holds the qualification and team locks before entering here.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 SELECT count(*) FILTER(WHERE team_id=p_team), count(*) INTO team_used,all_used
 FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=p_actor AND day=c.day;
 IF team_used>=3 OR all_used>=9 THEN RETURN ARRAY[]::text[]; END IF;
 -- The owner-approved six environments are uniformly sampled without replacement.
 -- Already recorded manual or automatic interactions for this actor/team/day are
 -- excluded. The caller holds both team and actor locks and commits the complete
 -- batch atomically; a failed transaction consumes neither plan nor quota.
 remaining_count:=least(3-team_used,9-all_used)::integer;
 SELECT ARRAY(
   SELECT 'ambient-0'||g::text FROM generate_series(1,6) AS g
   WHERE NOT EXISTS (
     SELECT FROM farm_v2_terrace.native_event_interactions_v1 e
     WHERE (e.actor_id,e.team_id,e.week,e.day,e.ambient)=(p_actor,p_team,p_week,p_day,'ambient-0'||g::text)
   )
   ORDER BY random()
   LIMIT remaining_count
 ) INTO plan_;
 IF cardinality(plan_) IS DISTINCT FROM remaining_count THEN RETURN NULL; END IF;
 RETURN plan_;
END $plan$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-interaction-batch
-- Closed native interaction adapter. The owner-only plan resolver must
-- return exactly the still-authorized ordered ambients for this team/day
-- using the approved planner, not client input or an invented default.
-- An explicit empty array means no interactions remain; NULL is unknown.

CREATE FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $interactions$
DECLARE
 seat_since timestamptz;
 qualification jsonb;
 plan_ text[];
 layer_ smallint;
 receipt jsonb;
 key_ text;
 i integer;
BEGIN
 IF to_regprocedure('farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_PLAN_UNAVAILABLE'; END IF;
 IF to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') IS NULL
    OR to_regclass('farm_v2_terrace.native_event_interactions_v1') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_NATIVE_EVENT_UNAVAILABLE'; END IF;

 SELECT seated_at INTO STRICT seat_since FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor);
 qualification:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
   p_actor,p_team,p_week,p_day,seat_since);
 IF qualification->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_QUALIFICATION_UNCONFIRMED'; END IF;

 -- Serialize the plan read against the exact native interaction writer,
 -- which takes this player/week lock after the team lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 plan_:=farm_v2_terrace.read_native_auto_interaction_plan_v1(p_actor,p_team,p_week,p_day);
 IF plan_ IS NULL OR cardinality(plan_)>3 OR
    (cardinality(plan_)>0 AND (array_ndims(plan_) IS DISTINCT FROM 1 OR array_lower(plan_,1) IS DISTINCT FROM 1))
    OR EXISTS (SELECT FROM unnest(plan_) AS x(ambient) WHERE ambient IS NULL OR ambient !~ '^ambient-0[1-6]$')
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_PLAN_INVALID'; END IF;

 FOR i IN 1..cardinality(plan_) LOOP
   -- An earlier interaction can change the layer. Read the already-locked
   -- authoritative board again; do not silently spend attempts in Buzhou.
   SELECT min(layer_no) INTO layer_ FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
   IF layer_ IS NULL OR layer_ NOT BETWEEN 1 AND 12
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_LAYER_UNAVAILABLE'; END IF;
   key_:=format('auto-event:v1:%s:%s:%s',p_team,to_char(p_day,'YYYY-MM-DD'),i);
   IF EXISTS (SELECT FROM farm_v2_terrace.native_event_interactions_v1
              WHERE (actor_id,request_key)=(p_actor,key_))
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_ORPHANED_REPLAY'; END IF;

   receipt:=farm_v2_terrace.commit_native_event_interaction_v1(
     p_actor,key_,p_team,p_week,layer_,plan_[i]);
   IF coalesce(receipt->>'status','') NOT IN ('ok','none')
      OR receipt->>'ambient_id' IS DISTINCT FROM plan_[i]
      OR receipt->'week_key' IS DISTINCT FROM to_jsonb(p_week)
      OR receipt->'day_key' IS DISTINCT FROM to_jsonb(p_day)
      OR NOT EXISTS (SELECT FROM farm_v2_terrace.native_event_interactions_v1 e
         WHERE (e.actor_id,e.request_key,e.week,e.team_id,e.day,e.ambient)
             =(p_actor,key_,p_week,p_team,p_day,plan_[i]))
   THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_RECEIPT_UNCONFIRMED'; END IF;
 END LOOP;
 RETURN jsonb_build_object('status','ok','initial_remaining',cardinality(plan_),'applied',cardinality(plan_));
END $interactions$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-sweep-entry
-- Private, closed candidate entry for the existing cron transport. No new
-- cron registration, activation, checkout, quota, reward rules or grants.
-- Deploy only after the server-owned interaction batch is present and attested.
-- A successful batch uses the actor's remaining independent daily interactions;
-- the same transaction rolls back both native phases when either is unconfirmed.

CREATE FUNCTION farm_v2_terrace.run_due_auto_hunts_v1() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $sweep$
DECLARE
 run_at timestamptz := clock_timestamp();
 c record;
 candidate record;
 taps jsonb;
 interactions jsonb;
 qualification jsonb;
 ran integer := 0;
 skipped integer := 0;
BEGIN
 IF NOT EXISTS (SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled)
 THEN RETURN jsonb_build_object('status','disabled','ran',0,'skipped',0); END IF;

 SELECT * INTO STRICT c FROM farm_v2_terrace.auto_hunt_daily_clock_v1(run_at);
 IF c.reached IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','not_due','ran',0,'skipped',0); END IF;

 -- The native interaction executor must resolve its server-owned plan, use
 -- the same daily quotas/reward authority as an explicit interaction and
 -- return {status:'ok',initial_remaining:N,applied:N}. A TAP receipt alone
 -- never proves the independent interaction execution.
 IF to_regprocedure('farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_AUTHORITY_UNAVAILABLE'; END IF;

 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-terrace-auto-sweep-v1',0))
 THEN RETURN jsonb_build_object('status','incomplete','ran',0,'skipped',0); END IF;

 FOR candidate IN
   SELECT * FROM farm_v2_terrace.read_due_native_auto_pending_taps_v1(run_at,NULL,NULL,33)
   ORDER BY team_id,actor_id
 LOOP
   -- Report a backlog as incomplete rather than acknowledging the daily sweep
   -- after only the first page. An authorized retry resumes from native receipts.
   IF ran+skipped>=32 THEN skipped:=skipped+1; EXIT; END IF;
   BEGIN
     -- Obtain the current team/seat, entitlement, opt-in and paid-authority
     -- locks before any interaction write. Both native phases keep these locks.
     qualification:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day,candidate.seated_at);
     IF qualification->>'status' IS DISTINCT FROM 'ok' THEN
       RAISE EXCEPTION 'TERRACE_AUTO_QUALIFICATION_UNCONFIRMED';
     END IF;

     interactions:=farm_v2_terrace.commit_paid_auto_interaction_batch_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day);
     IF interactions->>'status' IS DISTINCT FROM 'ok'
        OR jsonb_typeof(interactions->'initial_remaining') IS DISTINCT FROM 'number'
        OR coalesce(interactions->>'initial_remaining','') !~ '^[0-3]$'
        OR (interactions->'initial_remaining') IS DISTINCT FROM (interactions->'applied')
     THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_UNCONFIRMED'; END IF;

     -- Do not acknowledge a replayed/orphaned tap receipt. A non-settled tap
     -- aborts the subtransaction, including any interaction writes above.
     taps:=farm_v2_terrace.commit_paid_auto_tap_batch_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day);
     IF taps->>'status' IS DISTINCT FROM 'taps_settled'
        OR jsonb_typeof(taps->'receipts') IS DISTINCT FROM 'array' THEN
       RAISE EXCEPTION 'TERRACE_AUTO_TAPS_UNCONFIRMED';
     END IF;
     IF jsonb_array_length(taps->'receipts')>3 THEN
       RAISE EXCEPTION 'TERRACE_AUTO_TAPS_UNCONFIRMED';
     END IF;

     ran:=ran+1;
   EXCEPTION WHEN OTHERS THEN
     -- Per-candidate subtransaction rolls back any writes made by either
     -- phase without masking the incomplete day or leaking player data.
     skipped:=skipped+1;
   END;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN skipped=0 THEN 'ok' ELSE 'incomplete' END,
   'ran',ran,'skipped',skipped);
END $sweep$;
REVOKE ALL ON FUNCTION farm_v2_terrace.run_due_auto_hunts_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


-- Exact source: terrace-native-auto-scheduler-runtime-closed
-- Closed release candidate. Only the installed 970e5385 private sweep may be
-- invoked by the existing Farm service login. No player, plan, clock, target,
-- table grant or alternative rewards writer is exposed to the scheduler.

DO $preflight$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.run_due_auto_hunts_v1()');
BEGIN
 IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f
     AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
     AND NOT p.prosecdef AND p.provolatile='v' AND p.prorettype='jsonb'::regtype
     AND p.proconfig @> ARRAY['search_path=pg_catalog','lock_timeout=250ms']
     AND md5(replace(p.prosrc,E'\r\n',E'\n'))='decab80a99f44027fe5378e7b89af559')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime'
     AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('farm_v2_runtime',current_user,'MEMBER')
 OR NOT has_schema_privilege('farm_v2_runtime','farm_v2_terrace','USAGE')
 OR has_function_privilege('farm_v2_runtime',f,'EXECUTE')
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_AUTHORITY_MISMATCH'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)<>1
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE enabled)
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_INSTALL_REQUIRES_CLOSED'; END IF;
END $preflight$;

CREATE FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $invoke$
BEGIN
 IF session_user<>'farm_v2_runtime' OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_FORBIDDEN'; END IF;
 -- The exact existing private coordinator owns clock, qualification, plan,
 -- native transaction and receipt handling. Its own control lock is retained.
 RETURN farm_v2_terrace.run_due_auto_hunts_v1();
END $invoke$;
REVOKE ALL ON FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1() TO farm_v2_runtime;


-- Exact source: terrace-native-auto-control-runtime-closed
-- Closed native owner-status adapter. No table grants, purchase or scheduling
-- changes. Deploy separately only with the existing 0019 authority validated.

DO $preflight$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)');
BEGIN
 IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND p.prosecdef AND p.provolatile='v' AND p.prorettype='jsonb'::regtype
    AND p.proconfig @> ARRAY['search_path=pg_catalog']
    AND md5(replace(p.prosrc,E'\r\n',E'\n'))='486683246244bc05f7fd6b4a90d3f8e1')
 OR to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime'
    AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('farm_v2_runtime',current_user,'MEMBER')
 OR NOT has_schema_privilege('farm_v2_runtime','farm_v2_terrace','USAGE')
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_AUTO_STATUS_AUTHORITY_MISMATCH'; END IF;
END $preflight$;

CREATE FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(p_actor uuid,p_team uuid,p_week date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $status$
DECLARE seat_time timestamptz; owns boolean; opened boolean; opted boolean; rev int; current_week boolean;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_team IS NULL
    OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
    OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 SELECT seated_at INTO seat_time FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor);
 IF NOT FOUND OR seat_time IS NULL THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 SELECT EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor),
        EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled),
        EXISTS(SELECT FROM farm_v2_terrace.week_clock_v1(statement_timestamp()) c WHERE c.week=p_week AND NOT c.weekly_closed)
 INTO owns,opened,current_week;
 SELECT enabled,revision INTO opted,rev FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,seat_time);
 RETURN jsonb_build_object('status','ok','seatedAt',to_char(seat_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'revision',coalesce(rev,0),'owned',owns,'enabled',coalesce(opted,false),'canEnable',owns AND opened AND current_week AND seat_time<=statement_timestamp(),
 'purchaseAvailable',NOT owns AND opened);
END $status$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(uuid,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(uuid,uuid,date) TO farm_v2_runtime;
-- Existing authority enforces actor/request/action/OPEN permit, exact seat tenure,
-- CAS revision, and entitlement only for enable. Do not grant direct table access.
GRANT EXECUTE ON FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;


DO $auto_install_verify$
DECLARE sig text; f regprocedure; r text; table_name text;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
 OR (SELECT count(*) FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)<>1
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_entitlement_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_team_opt_in_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_native_tap_batches_v1)
 THEN RAISE EXCEPTION 'AUTO_NATIVE_INSTALL_CONTROL_MISMATCH'; END IF;
 FOREACH sig IN ARRAY ARRAY[
 'purchase_auto_hunt_with_attempt_v1(uuid,uuid,text)',
 'set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)',
 'read_native_auto_hunt_status_v1(uuid,uuid,date)',
 'invoke_scheduled_auto_hunts_v1()']
 LOOP
  f:=to_regprocedure('farm_v2_terrace.'||sig);
  IF f IS NULL OR NOT has_function_privilege('farm_v2_runtime',f,'EXECUTE')
  OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
  OR has_function_privilege('service_role',f,'EXECUTE')
  THEN RAISE EXCEPTION 'AUTO_NATIVE_INSTALL_WRAPPER_ACL_MISMATCH'; END IF;
 END LOOP;
 FOREACH sig IN ARRAY ARRAY[
 'purchase_auto_hunt_entitlement_v1(uuid)',
 'auto_hunt_daily_clock_v1(timestamptz)',
 'lock_scheduled_auto_paid_qualification_v1(uuid,uuid,date,date,timestamptz)',
 'commit_paid_auto_tap_batch_v1(uuid,uuid,date,date)',
 'read_due_native_auto_pending_taps_v1(timestamptz,uuid,uuid,int)',
 'read_native_auto_interaction_plan_v1(uuid,uuid,date,date)',
 'commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)',
 'run_due_auto_hunts_v1()']
 LOOP
  f:=to_regprocedure('farm_v2_terrace.'||sig);
  IF f IS NULL OR has_function_privilege('farm_v2_runtime',f,'EXECUTE')
  OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
  OR has_function_privilege('service_role',f,'EXECUTE')
  THEN RAISE EXCEPTION 'AUTO_NATIVE_INSTALL_PRIVATE_ACL_MISMATCH'; END IF;
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['auto_hunt_entitlement_v1','auto_hunt_run_control_v1','auto_hunt_team_opt_in_v1','auto_hunt_opt_in_receipt_v1','auto_hunt_native_tap_batches_v1']
 LOOP
  FOREACH r IN ARRAY ARRAY['farm_v2_runtime','anon','authenticated','service_role'] LOOP
   IF has_table_privilege(r,'farm_v2_terrace.'||table_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   THEN RAISE EXCEPTION 'AUTO_NATIVE_INSTALL_TABLE_ACL_MISMATCH'; END IF;
  END LOOP;
 END LOOP;
END $auto_install_verify$;

COMMIT;
