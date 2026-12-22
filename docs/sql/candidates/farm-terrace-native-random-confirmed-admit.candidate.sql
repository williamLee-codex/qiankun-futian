-- Owner-review only. Existing ordinary create/direct join functions are untouched.
-- The trusted paired coordinator alone may confirm a definitive Core provider
-- receipt in the existing journal. Never substitute a request header or timeout.
BEGIN;
DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_confirmed_admit_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace.lock_random_dual_db_seat_v1(uuid,text)') IS NULL
 OR to_regprocedure('farm_v2_terrace.record_random_recovery_step_v1(uuid,text,text,text)') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass
   AND conname='team_admission_receipts_v1_admission_kind_check' AND contype='c'
   AND pg_get_expr(conbin,conrelid) IN (
    '(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text]))',
    '(admission_kind = ANY (ARRAY[''ordinary_create''::text, ''direct_join''::text]))',
    '(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text, ''ordinary_renewal''::text]))'))
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_NATIVE_ADMIT_BASELINE_REQUIRED'; END IF;
END $install$;

DO $kinds$ DECLARE prior_ text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO prior_ FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass AND conname='team_admission_receipts_v1_admission_kind_check' AND contype='c';
 ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 DROP CONSTRAINT team_admission_receipts_v1_admission_kind_check;
 IF prior_='(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text, ''ordinary_renewal''::text]))' THEN
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random','ordinary_renewal'));
 ELSE
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random'));
 END IF;
END $kinds$;

CREATE FUNCTION farm_v2_terrace.admit_confirmed_random_pair_v1(p_operation uuid,p_actor uuid,p_attempt uuid,p_core_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $admit$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; r farm_v2_terrace.team_admission_receipts_v1%ROWTYPE;
 s record; farm_receipt text; final_state text;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_attempt IS NULL OR p_core_receipt IS NULL
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT q.* INTO op FROM farm_v2_terrace.random_recovery_v1 q
  WHERE (q.operation_id,q.actor_id)=(p_operation,p_actor) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- The provider receipt is first recorded by the trusted dual-store caller;
 -- querying the journal here does not manufacture a friend confirmation.
 PERFORM FROM farm_v2_terrace.random_recovery_step_v1 j WHERE j.operation_id=p_operation
  AND j.step IN ('core_create','core_existing') AND (j.provider,j.receipt_id)=('core',p_core_receipt::text);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT j.* INTO r FROM farm_v2_terrace.team_admission_receipts_v1 j
 WHERE (j.actor_id,j.request_id)=(p_actor,op.request_key);
 IF FOUND THEN
  IF op.state<>'completed' OR r.admission_kind<>'ordinary_random' OR (r.week,r.team_id) IS DISTINCT FROM (op.week,op.team_id)
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  SELECT j.receipt_id INTO farm_receipt FROM farm_v2_terrace.random_recovery_step_v1 j
   WHERE (j.operation_id,j.step,j.provider)=(p_operation,'farm_admit','farm');
  IF NOT FOUND OR farm_receipt IS DISTINCT FROM 'admit:'||p_operation::text
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','joined','operationId',p_operation,'receipt',farm_receipt,'teamId',r.team_id,'week',r.week,'seat',r.seat_no);
 END IF;

 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,op.request_key,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT seat.* INTO s FROM farm_v2_terrace.lock_random_dual_db_seat_v1(p_operation,p_core_receipt::text) seat;
 -- A closed gate, stale week, unavailable seat, or ambiguous provider result
 -- never creates a definitive refusal/compensation authorization.
 IF NOT FOUND OR (s.week,s.team_id,s.actor_id,s.request_key) IS DISTINCT FROM (op.week,op.team_id,p_actor,op.request_key)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 UPDATE farm_v2_terrace.team_seats_v1 t SET occupant_id=p_actor,occupant_team_lane=s.lane,seated_at=clock_timestamp()
  WHERE (t.week,t.team_id,t.seat_no)=(s.week,s.team_id,s.seat_no) AND t.occupant_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_RANDOM_SEAT_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no,admission_kind)
 VALUES (p_actor,op.request_key,s.week,s.team_id,s.lane,s.seat_no,'ordinary_random');
 farm_receipt:='admit:'||p_operation::text;
 final_state:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_admit','farm',farm_receipt);
 IF final_state IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','joined','operationId',p_operation,'receipt',farm_receipt,'teamId',s.team_id,'week',s.week,'seat',s.seat_no);
END $admit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
