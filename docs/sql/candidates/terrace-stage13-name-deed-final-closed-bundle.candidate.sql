-- Closed consolidated candidate. No gate activation, no production action.
-- Run AFTER #11 native-seat-mark prospective freeze and exact source epoch infrastructure. Pin reviewed spend source + ACL in session. No backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $formal$ BEGIN
 IF to_regclass('farm_v2_terrace.weekly_team_identity_v1') IS NULL
 OR to_regclass('farm_v2_terrace.board_source_epochs_v1') IS NULL
 OR to_regclass('farm_v2_terrace.harmony_week_frozen_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.freeze_harmony_name_deed_week_v1(date)') IS NULL
 OR position('native-terrace-seat-marks-v1' IN pg_get_functiondef('farm_v2_terrace.freeze_harmony_name_deed_week_v1(date)'::regprocedure))=0
 THEN RAISE EXCEPTION 'TERRACE_DEED_NATIVE_EPOCH_REQUIRED'; END IF;
END $formal$;
-- Exact source: terrace-name-deed-sealed-eligibility.candidate.sql SHA256 f34701141d4cd85138820e3d6d7a8235b0d0ba022e2fec354424d55303c9f3bb (outer tx omitted)
-- Private shared Name Deed eligibility. No renewal writer or runtime grants.

CREATE TABLE farm_v2_terrace.name_deed_purchase_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.name_deed_purchase_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.name_deed_purchase_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.name_deed_purchase_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.read_name_deed_eligibility_v1(
 p_actor uuid,p_team uuid,p_week date,p_tenure timestamptz,p_name_key text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $eligible$
DECLARE known_name text; n int;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
 OR p_tenure IS NULL OR NOT isfinite(p_tenure) OR p_name_key IS NULL OR p_at IS NULL
 OR NOT isfinite(p_at) OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required','qualifyingWeeks',0,'qualifies',false); END IF;
 SELECT name_key INTO known_name FROM farm_v2_terrace.name_deed_ownership_v1 WHERE owner_id=p_actor;
 IF FOUND THEN RETURN jsonb_build_object('status',CASE WHEN known_name=p_name_key THEN 'already_owned' ELSE 'already_owns_another_name' END,
   'qualifyingWeeks',0,'qualifies',false); END IF;
 IF p_tenure>p_at OR NOT EXISTS(SELECT FROM farm_v2_terrace.week_clock_v1(p_at) c WHERE c.week=p_week AND NOT c.weekly_closed)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id,s.role,s.role_ordinal,s.occupant_id,s.seated_at)=(p_week,p_team,'captain',1,p_actor,p_tenure))
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.weekly_team_identity_v1 t
  WHERE (t.week,t.team_id,t.name_key)=(p_week,p_team,p_name_key))
 THEN RETURN jsonb_build_object('status','not_eligible','qualifyingWeeks',0,'qualifies',false); END IF;

 SELECT count(*)::int INTO n FROM farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 e
 JOIN farm_v2_terrace.harmony_week_frozen_v1 f ON (f.week,f.sha256,f.finalized_at)=(e.week,e.settlement_sha,e.finalized_at)
 JOIN farm_v2_terrace.harmony_time_weeks_v1 w ON w.week=e.week
 JOIN farm_v2_terrace.board_source_epochs_v1 src ON src.week=e.week AND src.canonical_source_version='native-terrace-seat-marks-v1'
 WHERE (e.team_id,e.name_key,e.board)=(p_team,p_name_key,'harmony') AND e.week<p_week
  AND e.place BETWEEN 1 AND 3 AND f.cutoff=((f.week+7+time '05:00') AT TIME ZONE 'Asia/Taipei')
  AND f.finalized_at>=f.cutoff AND f.finalized_at<=p_at
  AND f.sha256=encode(sha256(convert_to(jsonb_build_object('week',f.week,'ranking',f.ranking)::text,'UTF8')),'hex')
  AND EXISTS(SELECT FROM jsonb_array_elements(f.ranking) WITH ORDINALITY entry(value,pos)
    WHERE entry.pos=e.place AND entry.value->'place'=to_jsonb(e.place)
     AND entry.value->>'teamId'=e.team_id::text AND entry.value->>'nameKey'=e.name_key
     AND jsonb_typeof(entry.value->'value')='number' AND (entry.value->>'value')::numeric>0);
 RETURN jsonb_build_object('status',CASE WHEN n>=3 THEN 'qualified' ELSE 'finalized_evidence_required' END,
  'qualifyingWeeks',n,'qualifies',n>=3);
END $eligible$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_name_deed_eligibility_v1(uuid,uuid,date,timestamptz,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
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
 RETURN jsonb_build_object('status','purchased','transactionId',id_);
END $buy$;


-- Exact source: terrace-native-name-deed-formal-wrapper.candidate.sql SHA256 7a636e7464b3fcef3d803b592be983e1d0562e1133b266d280d8497eff8f0433 (outer tx omitted)
-- Closed release candidate. Exact authenticated captain scope only. No historical fill.

DO $guard$
DECLARE spend regprocedure:=to_regprocedure('public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)');
BEGIN
 IF spend IS NULL OR current_user<>session_user OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=spend AND pg_get_userbyid(proowner)=current_user)
 OR coalesce(current_setting('farm_v2.terrace_core_crystal_spend_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR encode(sha256(convert_to(pg_get_functiondef(spend),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_crystal_spend_sha256',true)
 OR coalesce(current_setting('farm_v2.terrace_core_crystal_spend_acl_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR (SELECT encode(sha256(convert_to(coalesce(proacl,acldefault('f',proowner))::text,'UTF8')),'hex') FROM pg_proc WHERE oid=spend) IS DISTINCT FROM current_setting('farm_v2.terrace_core_crystal_spend_acl_sha256',true)
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','farm_v2_runtime']) r WHERE has_function_privilege(r,spend,'EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_CORE_SPEND_AUTHORITY_REQUIRED'; END IF;
 IF to_regclass('farm_v2_terrace.name_deed_purchase_gate_v1') IS NULL OR to_regprocedure('farm_v2_terrace.purchase_name_deed_v1(uuid,uuid,date,timestamptz,text)') IS NULL OR to_regprocedure('farm_v2_terrace.read_name_deed_eligibility_v1(uuid,uuid,date,timestamptz,text,timestamptz)') IS NULL OR to_regclass('farm_v2_terrace.weekly_team_identity_v1') IS NULL OR NOT EXISTS(SELECT FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton AND NOT enabled) THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_CLOSED_BASELINE_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_terrace.read_native_name_deed_status_v1(p_actor uuid)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $status$
DECLARE at_ timestamptz:=clock_timestamp(); c record; s record; n int; e jsonb; owned record;
BEGIN
 IF session_user<>'farm_v2_runtime' OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(at_);
 IF c.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT count(*) INTO n FROM farm_v2_terrace.team_seats_v1 x JOIN farm_v2_terrace.weekly_team_identity_v1 i USING(week,team_id)
 WHERE (x.week,x.occupant_id,x.role,x.role_ordinal)=(c.week,p_actor,'captain',1) AND x.seated_at<=at_;
 IF n=0 THEN RETURN jsonb_build_object('status','not_eligible'); ELSIF n<>1 THEN RETURN jsonb_build_object('status','team_selection_required'); END IF;
 SELECT x.team_id,x.seated_at,i.name_key,i.display_name INTO s FROM farm_v2_terrace.team_seats_v1 x JOIN farm_v2_terrace.weekly_team_identity_v1 i USING(week,team_id)
 WHERE (x.week,x.occupant_id,x.role,x.role_ordinal)=(c.week,p_actor,'captain',1) AND x.seated_at<=at_;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 e:=farm_v2_terrace.read_name_deed_eligibility_v1(p_actor,s.team_id,c.week,s.seated_at,s.name_key,at_);
 SELECT d.name_key,d.purchase_receipt_id INTO owned FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE owner_id=p_actor;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',c.week,'seatedAt',s.seated_at,'displayName',s.display_name,
 'eligibility',e,'owned',owned.name_key IS NOT NULL,'assigned',EXISTS(SELECT FROM farm_v2_terrace.read_current_name_deed_v1(s.team_id,c.week,at_) r WHERE r.owner_id=p_actor));
END $status$;
CREATE FUNCTION farm_v2_terrace.purchase_native_name_deed_with_attempt_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_tenure timestamptz)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $buy$
DECLARE name_ text; receipt jsonb; at_ timestamptz; c record;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_tenure IS NULL OR NOT isfinite(p_tenure) OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=(p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/name-deed/purchase','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/name-deed/purchase','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 -- Scope is checked before the permanent ledger's already-owned fast path.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,role,role_ordinal,occupant_id,seated_at)=(p_week,p_team,'captain',1,p_actor,p_tenure) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 at_:=clock_timestamp(); SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(at_);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed IS DISTINCT FROM false OR p_tenure>at_ THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT i.name_key INTO name_ FROM farm_v2_terrace.weekly_team_identity_v1 i WHERE (i.week,i.team_id)=(p_week,p_team);
 IF NOT FOUND OR name_ IS NULL THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 -- Preserve approved direct assignment for this week. Never replace another captain's assignment.
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_week_assignment_v1 d WHERE d.week=p_week AND (d.team_id=p_team OR d.owner_id=p_actor) AND (d.team_id,d.owner_id,d.name_key,d.captain_seated_at) IS DISTINCT FROM (p_team,p_actor,name_,p_tenure)) THEN RETURN jsonb_build_object('status','assignment_conflict'); END IF;
 receipt:=farm_v2_terrace.purchase_name_deed_v1(p_actor,p_team,p_week,p_tenure,name_);
 IF receipt->>'status' NOT IN ('purchased','already_owned') THEN RETURN receipt; END IF;
 IF receipt->>'transactionId' IS NULL OR NOT EXISTS(SELECT FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE (d.owner_id,d.name_key,d.purchase_receipt_id)=(p_actor,name_,(receipt->>'transactionId')::uuid)) THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_RECEIPT_UNCONFIRMED'; END IF;
 at_:=clock_timestamp(); SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(at_);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed IS DISTINCT FROM false THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_SCOPE_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.name_deed_week_assignment_v1(week,team_id,owner_id,name_key,captain_seated_at,assigned_at) VALUES(p_week,p_team,p_actor,name_,p_tenure,at_) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.read_current_name_deed_v1(p_team,p_week,at_) d WHERE (d.owner_id,d.name_key,d.captain_seated_at)=(p_actor,name_,p_tenure)) THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_ASSIGNMENT_UNCONFIRMED'; END IF;
 RETURN receipt||jsonb_build_object('teamId',p_team,'week',p_week,'assigned',true);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_name_deed_status_v1(uuid),farm_v2_terrace.purchase_native_name_deed_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_name_deed_status_v1(uuid),farm_v2_terrace.purchase_native_name_deed_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz) TO farm_v2_runtime;


DO $closed$ BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE enabled)
 THEN RAISE EXCEPTION 'TERRACE_DEED_INSTALL_MUST_REMAIN_CLOSED'; END IF; END $closed$;
COMMIT;
