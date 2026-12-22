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

-- Trusted final admission code must call this in its actual seat transaction;
-- these locks last to COMMIT. The receipt claim is never accepted from a player.
-- Returns only a locked seat candidate, not an admission or success receipt.
CREATE FUNCTION farm_v2_terrace.lock_random_dual_db_seat_v1(p_operation uuid,p_core_receipt text)
RETURNS TABLE(week date,team_id uuid,actor_id uuid,request_key text,lane smallint,seat_no smallint)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $lock$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; w record; stamp timestamptz; lane_ smallint; seat_ smallint; seats integer; members integer;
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
 IF NOT FOUND THEN RETURN; END IF;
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
 IF seats<>50 OR members NOT BETWEEN 2 AND 49 THEN RETURN; END IF;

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
