-- Owner-review only. Existing confirmed admission and exact recovery journal.
-- Invoker-only, no transport, no grant, no general refund/settlement authority.
BEGIN;
DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_refuse_release_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.record_random_recovery_step_v1(uuid,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_RELEASE_BASELINE_REQUIRED'; END IF;
END $install$;
CREATE FUNCTION farm_v2_terrace.refuse_confirmed_random_pair_v1(p_operation uuid,p_actor uuid,p_core_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $refuse$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; w record; cap record; opt record; reason text; receipt text; final_state text;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_core_receipt IS NULL OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r
  WHERE (r.operation_id,r.actor_id)=(p_operation,p_actor) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.random_recovery_step_v1 j WHERE j.operation_id=p_operation
  AND j.step IN ('core_create','core_existing') AND (j.provider,j.receipt_id)=('core',p_core_receipt::text);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT j.receipt_id INTO receipt FROM farm_v2_terrace.random_recovery_step_v1 j
  WHERE (j.operation_id,j.step,j.provider)=(p_operation,'farm_refuse_admit','farm');
 IF FOUND THEN
  IF receipt NOT IN ('refuse:'||p_operation::text||':week_closed','refuse:'||p_operation::text||':captain_replaced',
                     'refuse:'||p_operation::text||':captain_opted_out','refuse:'||p_operation::text||':team_full','refuse:'||p_operation::text||':weekly_lane_full') THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','refused','operationId',p_operation,'receipt',receipt);
 END IF;
 IF op.state NOT IN ('core_existing','core_created') THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- Closing a feature switch is not proof of refusal. Admission and refusal
 -- serialize under the same actor, existing team and exact journal locks.
 PERFORM FROM farm_v2_terrace.random_dual_db_admission_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(op.week,op.team_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.actor_id,r.request_id)=(op.actor_id,op.request_key))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(op.week,op.team_id,op.actor_id))
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(clock_timestamp());
 IF FOUND AND (w.week>op.week OR (w.week=op.week AND w.weekly_closed IS TRUE))
 THEN reason:='week_closed';
 ELSIF w.week=op.week AND w.weekly_closed IS FALSE THEN
  SELECT s.occupant_id,s.seated_at INTO cap FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id,s.role,s.role_ordinal)=(op.week,op.team_id,'captain',1) FOR SHARE;
  IF FOUND AND cap.occupant_id IS NOT NULL AND cap.seated_at IS NOT NULL
   AND (cap.occupant_id,cap.seated_at) IS DISTINCT FROM (op.captain_id,op.captain_seated_at)
  THEN reason:='captain_replaced';
  ELSIF FOUND AND (cap.occupant_id,cap.seated_at)=(op.captain_id,op.captain_seated_at) THEN
   SELECT s.enabled INTO opt FROM farm_v2_terrace.random_opt_in_v1 s
   WHERE (s.week,s.team_id,s.captain_id,s.seated_at)=(op.week,op.team_id,op.captain_id,op.captain_seated_at) FOR SHARE;
   IF FOUND AND opt.enabled IS FALSE THEN reason:='captain_opted_out';
   ELSIF FOUND AND opt.enabled IS TRUE THEN
    -- These are the identical native admission limits under its exact actor
    -- and team locks. A full seat/lane is a definitive refusal for this
    -- operation; it does not imply a future request must fail.
    IF (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(op.week,op.team_id))=50
     AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(op.week,op.team_id) AND s.occupant_id IS NULL)
    THEN reason:='team_full';
    ELSIF NOT EXISTS(SELECT FROM generate_series(1,3) g(lane)
     WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(op.week,op.actor_id,g.lane))
      AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(op.week,op.actor_id,g.lane)))
    THEN reason:='weekly_lane_full'; END IF;
   END IF;
  END IF;
 END IF;
 IF reason IS NULL THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 receipt:='refuse:'||p_operation::text||':'||reason;
 final_state:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_refuse_admit','farm',receipt);
 IF final_state IS DISTINCT FROM (CASE op.state WHEN 'core_created' THEN 'compensation_required' ELSE 'release_required' END)
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','refused','operationId',p_operation,'receipt',receipt);
END $refuse$;

-- Release only the reserved exact journal operation. No occupied seat is ever
-- cleared; a finalized native admission is immutable. A created Core relation
-- must have a durable exact Core revert ACK before the release.
CREATE FUNCTION farm_v2_terrace.release_refused_random_pair_v1(p_operation uuid,p_actor uuid,p_terminal_receipt text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $release$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; terminal text; result text; release_receipt text;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_terminal_receipt IS NULL OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r
 WHERE (r.operation_id,r.actor_id)=(p_operation,p_actor) FOR UPDATE;
 IF NOT FOUND OR op.state NOT IN ('release_required','core_reverted','released') THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.random_recovery_step_v1 j WHERE
  (j.operation_id,j.step,j.provider)=(p_operation,'farm_reserve','farm');
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- Infer which exact recovery obligation existed, including after replay.
 IF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_step_v1 j WHERE (j.operation_id,j.step,j.provider)=(p_operation,'core_create','core')) THEN
  SELECT j.receipt_id INTO terminal FROM farm_v2_terrace.random_recovery_step_v1 j WHERE
   (j.operation_id,j.step,j.provider)=(p_operation,'core_revert_created','core') AND
   EXISTS(SELECT FROM farm_v2_terrace.random_recovery_step_v1 s WHERE
    (s.operation_id,s.step,s.provider)=(p_operation,'farm_refuse_admit','farm') AND s.receipt_id IN ('refuse:'||p_operation::text||':week_closed','refuse:'||p_operation::text||':captain_replaced','refuse:'||p_operation::text||':captain_opted_out','refuse:'||p_operation::text||':team_full','refuse:'||p_operation::text||':weekly_lane_full'));
 ELSIF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_step_v1 j WHERE (j.operation_id,j.step,j.provider)=(p_operation,'core_existing','core')) THEN
  SELECT j.receipt_id INTO terminal FROM farm_v2_terrace.random_recovery_step_v1 j WHERE
   (j.operation_id,j.step,j.provider)=(p_operation,'farm_refuse_admit','farm') AND j.receipt_id IN ('refuse:'||p_operation::text||':week_closed','refuse:'||p_operation::text||':captain_replaced','refuse:'||p_operation::text||':captain_opted_out','refuse:'||p_operation::text||':team_full','refuse:'||p_operation::text||':weekly_lane_full');
 ELSE
  SELECT j.receipt_id INTO terminal FROM farm_v2_terrace.random_recovery_step_v1 j WHERE
   (j.operation_id,j.step,j.provider)=(p_operation,'core_refuse','core');
 END IF;
 IF terminal IS NULL OR terminal IS DISTINCT FROM p_terminal_receipt THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 release_receipt:='release:'||p_operation::text;
 IF op.state='released' THEN
  IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_recovery_step_v1 j WHERE
   (j.operation_id,j.step,j.provider,j.receipt_id)=(p_operation,'farm_release','farm',release_receipt))
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','released','operationId',p_operation,'receipt',release_receipt);
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(op.week,op.team_id) FOR UPDATE;
 IF NOT FOUND
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.actor_id,j.request_id)=(p_actor,op.request_key))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 j WHERE (j.week,j.team_id,j.occupant_id)=(op.week,op.team_id,p_actor))
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 result:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_release','farm',release_receipt);
 IF result IS DISTINCT FROM 'released' THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','released','operationId',p_operation,'receipt',release_receipt);
END $release$;
REVOKE ALL ON FUNCTION farm_v2_terrace.refuse_confirmed_random_pair_v1(uuid,uuid,uuid),
 farm_v2_terrace.release_refused_random_pair_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
