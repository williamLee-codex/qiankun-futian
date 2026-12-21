-- Isolated proposal: only native ordinary teams, not deed teams or public rollout.
-- Requires the real co-located Core/Farm catalog and separately scoped approval.
BEGIN;
DO $guard$
BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_database()<>'farm_terrace_native_random_explicit'
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'native-random-only'
 OR to_regprocedure('public.farm_v2_assert_friend_capacity(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_RANDOM_ISOLATION_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.random_admission_gate_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.random_admission_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.random_admission_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_admission_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
ALTER TABLE farm_v2_terrace.team_admission_receipts_v1
 DROP CONSTRAINT team_admission_receipts_v1_admission_kind_check;
ALTER TABLE farm_v2_terrace.team_admission_receipts_v1
 ADD CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random'));

CREATE FUNCTION farm_v2_terrace.match_native_ordinary_team_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_week date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
 SET search_path=pg_catalog SET lock_timeout='250ms' AS $match$
DECLARE prior farm_v2_terrace.team_admission_receipts_v1%ROWTYPE; selected record; c record;
 lane_ smallint; seat_ smallint; now_ timestamptz; pair_status text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_week IS NULL
 OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.team_admission_receipts_v1 WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF prior.week<>p_week OR prior.admission_kind<>'ordinary_random'
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','joined','teamId',prior.team_id,'week',prior.week,'seat',prior.seat_no);
 END IF;
 PERFORM FROM farm_v2_terrace.random_admission_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- A bounded, isolated-only table lock serializes legacy friendship INSERT
 -- paths that do not participate in the per-person capacity lock.
 BEGIN
  LOCK TABLE public.platform_friendships IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
  RETURN jsonb_build_object('status','retryable_busy');
 END;
 now_:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(now_);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed IS DISTINCT FROM false
 THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT e.* INTO selected FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,now_) e
 JOIN farm_v2_terrace.ordinary_team_identity_v1 i ON (i.team_id,i.week)=(e.team_id,p_week)
 WHERE e.active_count BETWEEN 2 AND 49 ORDER BY e.active_count,random(),e.team_id LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,selected.team_id) FOR UPDATE;
 PERFORM FROM farm_v2_terrace.team_seats_v1 s WHERE
  (s.week,s.team_id,s.role,s.role_ordinal,s.occupant_id,s.seated_at)=
  (p_week,selected.team_id,'captain',1,selected.captain_id,selected.captain_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 now_:=clock_timestamp();
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,now_) x
  WHERE (x.team_id,x.captain_id,x.captain_seated_at)=(selected.team_id,selected.captain_id,selected.captain_seated_at)
  AND x.active_count BETWEEN 2 AND 49)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane)
 WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(p_week,p_actor,g.lane))
 AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(p_week,p_actor,g.lane))
 ORDER BY g.lane LIMIT 1;
 IF lane_ IS NULL THEN RETURN jsonb_build_object('status','team_limit'); END IF;
 SELECT s.seat_no INTO seat_ FROM farm_v2_terrace.team_seats_v1 s WHERE
  (s.week,s.team_id)=(p_week,selected.team_id) AND s.occupant_id IS NULL ORDER BY s.seat_no LIMIT 1 FOR UPDATE;
 IF seat_ IS NULL THEN RETURN jsonb_build_object('status','team_full'); END IF;
 SELECT f.status::text INTO pair_status FROM public.platform_friendships f WHERE
 (f.user_a_id,f.user_b_id)=(least(p_actor,selected.captain_id),greatest(p_actor,selected.captain_id)) FOR SHARE;
 IF pair_status IS NOT NULL AND pair_status<>'active' THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 IF pair_status IS NULL THEN
  PERFORM public.farm_v2_assert_friend_capacity(p_actor,selected.captain_id);
 END IF;
 now_:=clock_timestamp();
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,now_) x
  WHERE (x.team_id,x.captain_id,x.captain_seated_at)=(selected.team_id,selected.captain_id,selected.captain_seated_at)
  AND x.active_count BETWEEN 2 AND 49)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF pair_status IS NULL THEN
  INSERT INTO public.platform_friendships(user_a_id,user_b_id,status)
  VALUES(least(p_actor,selected.captain_id),greatest(p_actor,selected.captain_id),'active');
 END IF;
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=p_actor,occupant_team_lane=lane_,seated_at=now_
 WHERE (week,team_id,seat_no)=(p_week,selected.team_id,seat_) AND occupant_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_RANDOM_SEAT_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no,admission_kind)
 VALUES(p_actor,p_request,p_week,selected.team_id,lane_,seat_,'ordinary_random');
 RETURN jsonb_build_object('status','joined','teamId',selected.team_id,'week',p_week,'seat',seat_);
END $match$;
REVOKE ALL ON FUNCTION farm_v2_terrace.match_native_ordinary_team_v1(uuid,uuid,text,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.match_native_ordinary_team_v1(uuid,uuid,text,date) TO farm_v2_runtime;
COMMIT;
