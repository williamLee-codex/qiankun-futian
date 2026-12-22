-- 2026-12-22 18:42 approved: purchase immediately assigns the exact incumbent
-- current-week team; original 88 remains paid, no new 38 charge, next eligible
-- renewal uses existing zero-fee authority. No grants, backfill or gate opening.
BEGIN;
DO $install$ DECLARE oid_ oid:=to_regprocedure('farm_v2_terrace.purchase_name_deed_v1(uuid,uuid,date,timestamptz,text)'); BEGIN
 IF current_setting('farm_v2.terrace_name_deed_current_use_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=oid_ AND md5(prosrc)='49cf0bf317cd71144fdc62ab2c7fa22a' AND NOT prosecdef AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user))
 OR to_regclass('farm_v2_terrace.name_deed_use_gate_v1') IS NULL
 OR to_regclass('farm_v2_terrace.name_deed_week_assignment_v1') IS NULL
 OR EXISTS(SELECT FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace.name_deed_use_gate_v1 WHERE enabled)
 THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_CURRENT_USE_BASE_REQUIRED'; END IF;
END $install$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.purchase_name_deed_v1(
 p_actor uuid,p_team uuid,p_week date,p_tenure timestamptz,p_name_key text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $buy$
DECLARE name_ text; saved record; receipt jsonb; tx jsonb; wallet_state text; c record; at_ timestamptz; eligibility jsonb; id_ uuid;
 reason constant text := 'farm_terrace_name_deed_purchase';
 purchase_key constant text := 'farm-v2:terrace:name-deed:v1';
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
 OR p_tenure IS NULL OR NOT isfinite(p_tenure) OR p_name_key IS NULL
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT d.name_key,d.purchase_receipt_id INTO saved FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE owner_id=p_actor;
 IF FOUND THEN
  IF saved.name_key<>p_name_key THEN RETURN jsonb_build_object('status','already_owns_another_name'); END IF;
  RETURN jsonb_build_object('status','already_owned','transactionId',saved.purchase_receipt_id);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||p_name_key,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE d.name_key=p_name_key)
 THEN RETURN jsonb_build_object('status','name_already_owned'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE
  (week,team_id,role,role_ordinal,occupant_id,seated_at)=(p_week,p_team,'captain',1,p_actor,p_tenure) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 SELECT t.display_name INTO name_ FROM farm_v2_terrace.weekly_team_identity_v1 t
 WHERE (t.week,t.team_id,t.name_key)=(p_week,p_team,p_name_key) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_actor::text,0));
 SELECT status INTO wallet_state FROM public.core_wallets WHERE owner_id=p_actor FOR UPDATE;
 at_:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(at_);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed IS DISTINCT FROM false OR p_tenure>at_
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 eligibility:=farm_v2_terrace.read_name_deed_eligibility_v1(p_actor,p_team,p_week,p_tenure,p_name_key,at_);
 IF eligibility->'qualifies' IS DISTINCT FROM 'true'::jsonb THEN RETURN eligibility; END IF;
 -- No activation by this migration. Require a reviewed continuity producer first.
 PERFORM FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','purchase_closed'); END IF;
 -- User-approved current-week assignment is inseparable from a new purchase.
 -- Keep purchases closed whenever the existing name-deed use authority is closed.
 PERFORM FROM farm_v2_terrace.name_deed_use_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','purchase_closed'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_week_assignment_v1 a
           WHERE a.week=p_week AND (a.team_id=p_team OR a.owner_id=p_actor))
 THEN RETURN jsonb_build_object('status','name_deed_assignment_conflict'); END IF;
 IF wallet_state IS NULL THEN RETURN jsonb_build_object('status','insufficient_funds'); END IF;
 IF wallet_state IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('status','wallet_not_active'); END IF;
 receipt:=public.core_wallet_spend_crystals(p_actor,99,purchase_key,reason,p_name_key,reason);
 IF receipt->>'result_status' IN ('insufficient_funds','wallet_not_active') THEN
   RETURN jsonb_build_object('status',receipt->>'result_status');
 END IF;
 tx:=receipt->'transaction';
 IF receipt->>'result_status' IS DISTINCT FROM 'created'
 OR tx->>'owner_id' IS DISTINCT FROM p_actor::text OR tx->>'amount' IS DISTINCT FROM '99'
 OR tx->>'currency' IS DISTINCT FROM 'crystal' OR tx->>'direction' IS DISTINCT FROM 'debit'
 OR tx->>'reason' IS DISTINCT FROM reason OR tx->>'reference_type' IS DISTINCT FROM reason
 OR tx->>'reference_id' IS DISTINCT FROM p_name_key OR tx->>'idempotency_key' IS DISTINCT FROM purchase_key
 OR tx->>'reversal_of' IS NOT NULL
 OR coalesce((tx->>'free_crystal_amount')::int,-1) NOT BETWEEN 0 AND 99
 OR coalesce((tx->>'paid_crystal_amount')::int,-1) NOT BETWEEN 0 AND 99
 OR ((tx->>'free_crystal_amount')::int+(tx->>'paid_crystal_amount')::int) IS DISTINCT FROM 99
 THEN RAISE EXCEPTION 'NAME_DEED_CENTRAL_RECEIPT_UNCONFIRMED'; END IF;
 id_:=(tx->>'id')::uuid;
 INSERT INTO farm_v2_terrace.name_deed_ownership_v1(owner_id,name_key,display_name,purchase_receipt_id,awarded_at)
 VALUES(p_actor,p_name_key,name_,id_,at_);
 -- The exact current captain seat and weekly identity are already locked above.
 -- No farm coin refund, no extra 38 debit, and no new team or wallet entry.
 INSERT INTO farm_v2_terrace.name_deed_week_assignment_v1
 (week,team_id,owner_id,name_key,captain_seated_at,assigned_at)
 VALUES(p_week,p_team,p_actor,p_name_key,p_tenure,at_);
 RETURN jsonb_build_object('status','purchased','transactionId',id_);
END $buy$;
-- Existing owned replays never issue new ownership or fabricate absent historic
-- assignment. A historic receipt lacks team/tenure and is not a backfill proof.
COMMIT;
