-- Closed owner-review candidate. No runtime grant, HTTP mount or friendship write.
BEGIN;
DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_admission_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace.next_random_recovery_v1(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.week_clock_v1(timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_ADMISSION_OWNER_REVIEW_REQUIRED'; END IF;
END $install$;
CREATE TABLE farm_v2_terrace.random_dual_db_admission_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.random_dual_db_admission_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.random_dual_db_admission_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_dual_db_admission_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Same approved class at selection, reservation and final seat lock. A Name Deed
-- team with just its active captain is admissible; ordinary teams still require
-- two active members. A disabled Name Deed gate never silently downgrades an
-- already-assigned Name Deed team into the ordinary class.
CREATE FUNCTION farm_v2_terrace.random_admission_member_floor_v1(p_team uuid,p_week date,p_captain uuid,p_term timestamptz,p_at timestamptz)
 RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $floor$
DECLARE deed boolean; gate boolean;
BEGIN
 IF to_regprocedure('farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)') IS NULL THEN RETURN 2; END IF;
 EXECUTE 'select exists(select from farm_v2_terrace.read_current_name_deed_v1($1,$2,$3) d where (d.owner_id,d.captain_seated_at)=($4,$5))' INTO deed USING p_team,p_week,p_at,p_captain,p_term;
 IF deed IS DISTINCT FROM true THEN RETURN 2; END IF;
 IF to_regclass('farm_v2_terrace.name_deed_purchase_gate_v1') IS NULL THEN RETURN 50; END IF;
 EXECUTE 'select enabled from farm_v2_terrace.name_deed_purchase_gate_v1 where singleton for share' INTO gate;
 RETURN CASE WHEN gate IS TRUE THEN 1 ELSE 50 END;
END $floor$;
REVOKE ALL ON FUNCTION farm_v2_terrace.random_admission_member_floor_v1(uuid,date,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Trusted coordinator prep only: accepts a server-selected exact roster tuple,
-- never a player-selected team. The existing auth permit, captain tenure, opt-in,
-- open week, native seat and lane checks all run before the durable receipt.
-- This is only a reserved intent, never a seat or a Core friendship success.
CREATE FUNCTION farm_v2_terrace.reserve_random_dual_db_intent_v1(
 p_operation uuid,p_actor uuid,p_attempt uuid,p_request text,p_week date,p_team uuid,p_captain uuid,p_term timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $reserve$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; stamp timestamptz; w record; receipt text; state_ text; identity_ok boolean;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL OR p_captain IS NULL OR p_captain=p_actor
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_week IS NULL OR NOT isfinite(p_week)
 OR p_term IS NULL OR NOT isfinite(p_term) OR current_setting('transaction_isolation')<>'read committed'
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
 (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE (r.actor_id,r.request_key)=(p_actor,p_request) FOR UPDATE;
 IF FOUND THEN
  SELECT j.receipt_id INTO receipt FROM farm_v2_terrace.random_recovery_step_v1 j WHERE (j.operation_id,j.step,j.provider)=(op.operation_id,'farm_reserve','farm');
  IF NOT FOUND OR receipt IS DISTINCT FROM 'reserve:'||op.operation_id::text THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','reserved_intent','operationId',op.operation_id,'receipt',receipt,'teamId',op.team_id,'captainId',op.captain_id,'week',op.week,'captainSeatedAt',op.captain_seated_at,'state',op.state);
 END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r WHERE r.actor_id=p_actor AND r.state NOT IN ('completed','released'))
 THEN RETURN jsonb_build_object('status','pending'); END IF;
 PERFORM FROM farm_v2_terrace.random_dual_db_admission_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_available'); END IF;
 PERFORM FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(p_week,p_team) FOR SHARE;
 IF NOT FOUND THEN
  IF to_regprocedure('farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid)') IS NULL THEN RETURN jsonb_build_object('status','not_available'); END IF;
  EXECUTE 'select farm_v2_terrace.native_ordinary_team_identity_exists_v1($1,$2)' INTO identity_ok USING p_week,p_team;
  IF identity_ok IS NOT TRUE THEN RETURN jsonb_build_object('status','not_available'); END IF;
 END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 c WHERE (c.week,c.team_id,c.role,c.role_ordinal,c.occupant_id,c.seated_at)=(p_week,p_team,'captain',1,p_captain,p_term) FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_captain) IS NOT TRUE THEN RETURN jsonb_build_object('status','not_available'); END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_v1 o WHERE (o.week,o.team_id,o.captain_id,o.seated_at)=(p_week,p_team,p_captain,p_term) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_available'); END IF;
 stamp:=clock_timestamp(); SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.week IS DISTINCT FROM p_week OR w.weekly_closed IS DISTINCT FROM false OR p_term>stamp
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(p_week,p_team,p_actor))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.team_id,r.actor_id)=(p_week,p_team,p_actor) OR (r.actor_id,r.request_id)=(p_actor,p_request))
 OR (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team))<>50
 OR (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL AND s.seated_at<=stamp AND public.farm_v2_identity_active(s.occupant_id) IS TRUE) NOT BETWEEN farm_v2_terrace.random_admission_member_floor_v1(p_team,p_week,p_captain,p_term,stamp) AND 49
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NULL)
 OR NOT EXISTS(SELECT FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.actor_id,r.lane)=(p_week,p_actor,g.lane))
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(p_week,p_actor,g.lane)))
 THEN RETURN jsonb_build_object('status','not_available'); END IF;
 INSERT INTO farm_v2_terrace.random_recovery_v1(operation_id,actor_id,request_key,week,team_id,captain_id,captain_seated_at)
 VALUES(p_operation,p_actor,p_request,p_week,p_team,p_captain,p_term);
 receipt:='reserve:'||p_operation::text;
 state_:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_reserve','farm',receipt);
 IF state_ IS DISTINCT FROM 'farm_reserved' THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','reserved_intent','operationId',p_operation,'receipt',receipt,'teamId',p_team,'captainId',p_captain,'week',p_week,'captainSeatedAt',p_term,'state',state_);
END $reserve$;
REVOKE ALL ON FUNCTION farm_v2_terrace.reserve_random_dual_db_intent_v1(uuid,uuid,uuid,text,date,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Trusted final admission code must call this in its actual seat transaction;
-- these locks last to COMMIT. The receipt claim is never accepted from a player.
-- Returns only a locked seat candidate, not an admission or success receipt.
CREATE FUNCTION farm_v2_terrace.lock_random_dual_db_seat_v1(p_operation uuid,p_core_receipt text)
RETURNS TABLE(week date,team_id uuid,actor_id uuid,request_key text,lane smallint,seat_no smallint)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $lock$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; w record; stamp timestamptz; lane_ smallint; seat_ smallint; seats integer; members integer; identity_ok boolean;
BEGIN
 IF p_operation IS NULL OR p_core_receipt IS NULL OR length(p_core_receipt)>120
 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_dual_db_admission_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE r.operation_id=p_operation;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||op.actor_id::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE r.operation_id=p_operation FOR UPDATE;
 IF NOT FOUND OR op.state NOT IN ('core_existing','core_created') THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.next_random_recovery_v1(p_operation) n
  WHERE (n.provider,n.action,n.prerequisite_receipt)=('farm','admit',p_core_receipt);
 IF NOT FOUND OR public.farm_v2_identity_active(op.actor_id) IS NOT TRUE
 OR public.farm_v2_identity_active(op.captain_id) IS NOT TRUE THEN RETURN; END IF;

 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(op.week,op.team_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(op.week,op.team_id) FOR SHARE;
 IF NOT FOUND THEN
  IF to_regprocedure('farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid)') IS NULL THEN RETURN; END IF;
  EXECUTE 'select farm_v2_terrace.native_ordinary_team_identity_exists_v1($1,$2)' INTO identity_ok USING op.week,op.team_id;
  IF identity_ok IS NOT TRUE THEN RETURN; END IF;
 END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 c WHERE
  (c.week,c.team_id,c.role,c.role_ordinal,c.occupant_id,c.seated_at)=(op.week,op.team_id,'captain',1,op.captain_id,op.captain_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_v1 o WHERE
  (o.week,o.team_id,o.captain_id,o.seated_at)=(op.week,op.team_id,op.captain_id,op.captain_seated_at) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 stamp:=clock_timestamp();
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.week IS DISTINCT FROM op.week OR w.weekly_closed IS DISTINCT FROM false OR op.captain_seated_at>stamp THEN RETURN; END IF;

 IF EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(op.week,op.team_id,op.actor_id))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE
  (j.week,j.team_id,j.actor_id)=(op.week,op.team_id,op.actor_id) OR (j.actor_id,j.request_id)=(op.actor_id,op.request_key))
 THEN RETURN; END IF;
 SELECT count(*)::int,count(*) FILTER (WHERE s.occupant_id IS NOT NULL AND s.seated_at<=stamp
  AND public.farm_v2_identity_active(s.occupant_id) IS TRUE)::int INTO seats,members
 FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(op.week,op.team_id);
 IF seats<>50 OR members NOT BETWEEN farm_v2_terrace.random_admission_member_floor_v1(op.team_id,op.week,op.captain_id,op.captain_seated_at,stamp) AND 49 THEN RETURN; END IF;

 SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane)
 WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(op.week,op.actor_id,g.lane))
 AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(op.week,op.actor_id,g.lane))
 ORDER BY g.lane LIMIT 1;
 IF lane_ IS NULL THEN RETURN; END IF;
 SELECT s.seat_no INTO seat_ FROM farm_v2_terrace.team_seats_v1 s
 WHERE (s.week,s.team_id)=(op.week,op.team_id) AND s.occupant_id IS NULL
 ORDER BY s.seat_no LIMIT 1 FOR UPDATE;
 IF seat_ IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT op.week,op.team_id,op.actor_id,op.request_key,lane_,seat_;
END $lock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_random_dual_db_seat_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
