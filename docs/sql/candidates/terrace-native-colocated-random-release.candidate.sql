-- Closed exact same-database adapter. Install only after catalog proves BOTH
-- native Farm and canonical Core friendship capacity/edge authority are colocated.
-- No provider is exposed; each existing owner-only receipt executes in ONE tx.
BEGIN;
DO $guard$
DECLARE cap regprocedure:=to_regprocedure('public.farm_v2_assert_friend_capacity(uuid,uuid)');
  cap_read regprocedure:=to_regprocedure('public.farm_v2_friend_capacity(uuid)'); owner_ oid;
BEGIN
 SELECT oid INTO owner_ FROM pg_roles WHERE rolname=current_user;
 IF current_user<>session_user OR owner_ IS NULL OR cap IS NULL OR cap_read IS NULL
 OR coalesce(current_setting('farm_v2.terrace_core_assert_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR coalesce(current_setting('farm_v2.terrace_core_capacity_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR encode(sha256(convert_to(pg_get_functiondef(cap),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_assert_source_sha256',true)
 OR encode(sha256(convert_to(pg_get_functiondef(cap_read),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_capacity_source_sha256',true)
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN(cap,cap_read) AND proowner<>owner_)
 OR to_regclass('public.platform_friendships') IS NULL OR to_regclass('public.farm_v2_paid_operations') IS NULL
 OR to_regprocedure('farm_v2_terrace.pick_native_random_candidate_v1(uuid,date,boolean)') IS NULL
 OR to_regprocedure('farm_v2_terrace.reserve_random_dual_db_intent_v1(uuid,uuid,uuid,text,date,uuid,uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('farm_terrace_random_friend.ensure_friend(uuid,uuid,uuid,uuid,date,timestamptz,text)') IS NULL
 OR to_regprocedure('farm_terrace_random_friend.confirm_admitted(uuid,uuid,text)') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_dual_db_admission_gate_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_terrace_random_friend.gate WHERE singleton AND NOT enabled)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 THEN RAISE EXCEPTION 'TERRACE_COLOCATED_RANDOM_CLOSED_AUTHORITY_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.random_colocated_gate_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.random_colocated_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.random_colocated_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_colocated_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.match_native_colocated_team_v1(p_actor uuid,p_attempt uuid,p_request text,p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='250ms' AS $match$
DECLARE prior farm_v2_terrace.team_admission_receipts_v1%ROWTYPE; picked record; w record; deed_on boolean:=false;
 reserved jsonb; friend jsonb; admitted jsonb; confirmed jsonb; core_id uuid; result_state text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
 OR extract(isodow FROM p_week)<>1 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=
  (p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.team_admission_receipts_v1 WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF prior.week<>p_week OR prior.admission_kind<>'ordinary_random' THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  -- For this adapter, success must prove the exact committed Core+Farm receipt.
  IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r JOIN farm_terrace_random_friend.receipt f ON f.operation_id=r.operation_id
     WHERE (r.actor_id,r.request_key,r.week,r.team_id,r.state)=(p_actor,p_request,p_week,prior.team_id,'completed')
       AND (f.actor_id,f.week,f.team_id)=(p_actor,p_week,prior.team_id) AND f.state IN ('confirmed','confirmed_existing')
       AND f.farm_admit_receipt='admit:'||r.operation_id::text)
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','joined','teamId',prior.team_id,'week',prior.week,'seat',prior.seat_no);
 END IF;
 PERFORM FROM farm_v2_terrace.random_colocated_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(clock_timestamp());
 IF w.week IS DISTINCT FROM p_week OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF to_regclass('farm_v2_terrace.name_deed_purchase_gate_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton FOR SHARE' INTO deed_on;
 END IF;
 SELECT * INTO picked FROM farm_v2_terrace.pick_native_random_candidate_v1(p_actor,p_week,coalesce(deed_on,false));
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 -- The prior Farm reservation takes the native team lock, exact captain tenure,
 -- opt-in and free seat lane checks. Core capacity/edge authority is unchanged.
 -- Any nonconfirmed result AFTER preparation rolls back every local provider
 -- write in this subtransaction. No compensation or timeout-driven deletes.
 BEGIN
  reserved:=farm_v2_terrace.reserve_random_dual_db_intent_v1(p_attempt,p_actor,p_attempt,p_request,p_week,picked.team_id,picked.captain_id,picked.captain_seated_at);
  IF reserved->>'status' IS DISTINCT FROM 'reserved_intent' OR reserved->>'operationId' IS DISTINCT FROM p_attempt::text
     OR reserved->>'receipt' IS DISTINCT FROM ('reserve:'||p_attempt::text) THEN RAISE EXCEPTION 'RESERVATION_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  friend:=farm_terrace_random_friend.ensure_friend(p_attempt,p_actor,picked.captain_id,picked.team_id,p_week,picked.captain_seated_at,reserved->>'receipt');
  IF friend->>'status'='refused' AND friend->>'reason' IN ('FRIEND_CAPACITY_FULL','FRIEND_NOT_ELIGIBLE') THEN
   RAISE EXCEPTION '%',friend->>'reason' USING ERRCODE='P0002'; END IF;
  IF friend->>'status' NOT IN ('created','existing') OR friend->>'receipt' IS NULL THEN RAISE EXCEPTION 'CORE_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  core_id:=(friend->>'receipt')::uuid;
  result_state:=farm_v2_terrace.record_random_recovery_step_v1(p_attempt,CASE WHEN friend->>'status'='created' THEN 'core_create' ELSE 'core_existing' END,'core',core_id::text);
  IF result_state IS DISTINCT FROM (CASE WHEN friend->>'status'='created' THEN 'core_created' ELSE 'core_existing' END) THEN RAISE EXCEPTION 'CORE_RECEIPT_NOT_CONFIRMED'; END IF;
  admitted:=farm_v2_terrace.admit_confirmed_random_pair_v1(p_attempt,p_actor,p_attempt,core_id);
  IF admitted->>'status' IS DISTINCT FROM 'joined' OR admitted->>'operationId' IS DISTINCT FROM p_attempt::text
     OR admitted->>'receipt' IS DISTINCT FROM 'admit:'||p_attempt::text OR admitted->>'teamId' IS DISTINCT FROM picked.team_id::text
     OR admitted->>'week' IS DISTINCT FROM p_week::text THEN RAISE EXCEPTION 'FARM_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  confirmed:=farm_terrace_random_friend.confirm_admitted(p_attempt,core_id,admitted->>'receipt');
  IF confirmed->>'status' IS DISTINCT FROM 'confirmed' OR confirmed->>'receipt' IS DISTINCT FROM core_id::text OR confirmed->>'farmReceipt' IS DISTINCT FROM admitted->>'receipt'
  THEN RAISE EXCEPTION 'CORE_FINAL_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('status','joined','teamId',admitted->'teamId','week',admitted->'week','seat',admitted->'seat');
 EXCEPTION WHEN no_data_found THEN
  IF SQLERRM='FRIEND_CAPACITY_FULL' THEN RETURN jsonb_build_object('status','friend_capacity_full');
  ELSIF SQLERRM='FRIEND_NOT_ELIGIBLE' THEN RETURN jsonb_build_object('status','friend_not_eligible');
  ELSE RETURN jsonb_build_object('status','unconfirmed'); END IF;
 END;
END $match$;
REVOKE ALL ON FUNCTION farm_v2_terrace.match_native_colocated_team_v1(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.match_native_colocated_team_v1(uuid,uuid,text,date) TO farm_v2_runtime;
-- Runtime can only read its own captain tenure(s), never a roster, and the
-- raw opt-in setter is replaced by one narrow permit-bound wrapper.
CREATE FUNCTION farm_v2_terrace.read_native_random_status_v1(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $status$
DECLARE w record; stamp timestamptz:=statement_timestamp(); captains jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_colocated_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_dual_db_admission_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_terrace_random_friend.gate WHERE singleton AND enabled) THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.weekly_closed IS DISTINCT FROM false OR w.week IS NULL THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('teamId',s.team_id,'seatedAt',s.seated_at,'enabled',coalesce(o.enabled,false),'revision',coalesce(o.revision,0)) ORDER BY s.team_id),'[]') INTO captains
 FROM farm_v2_terrace.team_seats_v1 s LEFT JOIN farm_v2_terrace.random_opt_in_v1 o ON (o.week,o.team_id,o.captain_id,o.seated_at)=(s.week,s.team_id,s.occupant_id,s.seated_at)
 WHERE (s.week,s.occupant_id,s.role,s.role_ordinal)=(w.week,p_actor,'captain',1) AND s.seated_at<=stamp;
 RETURN jsonb_build_object('status','ok','week',w.week,'captains',captains);
END $status$;
CREATE FUNCTION farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_tenure timestamptz,p_enabled boolean,p_revision int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $setter$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/team/random-opt-in','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 -- Existing setter validates authorization attempt, actor, current captain seat,
 -- exact scope, revision, request key, and preserves replay before gating.
 RETURN farm_v2_terrace.set_random_opt_in_v1(p_actor,p_attempt,p_request,p_team,p_week,p_tenure,p_enabled,p_revision);
END $setter$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_random_status_v1(uuid),farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_random_status_v1(uuid),farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;
COMMIT;
