-- Closed release candidate. Exact authenticated captain scope only. No historical fill.
BEGIN;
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
COMMIT;
