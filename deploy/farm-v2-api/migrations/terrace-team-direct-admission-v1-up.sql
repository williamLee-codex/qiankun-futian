-- Direct friend admission on the canonical weekly seat ledger. Default closed.
BEGIN;
DO $preflight$
BEGIN
 IF to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('public.platform_friendships') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR (SELECT encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
     FROM pg_proc p WHERE p.oid=to_regprocedure('public.farm_v2_read_friend_access(uuid,uuid)'))
    IS DISTINCT FROM 'fa167c6eec38114bd334bc794fcbf1d19624e83d62cb773013af2701ec49bd0f'
 THEN RAISE EXCEPTION 'TERRACE_ADMISSION_AUTHORITY_CHANGED'; END IF;
END $preflight$;
CREATE TABLE farm_v2_terrace.team_admission_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), direct_enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.team_admission_control_v1(singleton) VALUES(true);
CREATE TABLE farm_v2_terrace.team_admission_receipts_v1 (
 actor_id uuid NOT NULL, request_id text NOT NULL, week date NOT NULL, team_id uuid NOT NULL,
 lane smallint NOT NULL CHECK(lane BETWEEN 1 AND 3), seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 50),
 admission_kind text NOT NULL DEFAULT 'direct_join' CHECK(admission_kind IN ('direct_join','ordinary_create')),
 PRIMARY KEY(actor_id,request_id), UNIQUE(week,actor_id,lane), UNIQUE(week,actor_id,team_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1(week,team_id)
);
ALTER TABLE farm_v2_terrace.team_admission_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.team_admission_control_v1,farm_v2_terrace.team_admission_receipts_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER terrace_admission_receipt_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.team_admission_receipts_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.join_direct_friend_team_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $join$
DECLARE prior farm_v2_terrace.team_admission_receipts_v1%ROWTYPE;
        week_ date; closed boolean; captain uuid; lane_ smallint; seat_ smallint; member_at timestamptz;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a
  WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
   (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/join','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 -- One actor across all teams; then the team-week lock shared with opening and seat writers.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.team_admission_receipts_v1
  WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF prior.team_id<>p_team OR prior.admission_kind<>'direct_join' THEN RAISE EXCEPTION 'TERRACE_TEAM_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('status','joined','teamId',prior.team_id,'week',prior.week,'seat',prior.seat_no);
 END IF;
 PERFORM FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND direct_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT c.week,c.weekly_closed INTO week_,closed FROM farm_v2_terrace.week_clock_v1(clock_timestamp()) c;
 IF closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(week_,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 SELECT s.occupant_id INTO captain FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id,s.role,s.role_ordinal)=(week_,p_team,'captain',1)
  AND s.seated_at<=clock_timestamp() FOR SHARE;
 IF captain IS NULL OR captain=p_actor OR public.farm_v2_identity_active(captain) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','not_eligible');
 END IF;
 -- Read and lock the same bilateral relationship that Core's attested RPC uses.
 PERFORM FROM public.platform_friendships f WHERE
  (f.user_a_id,f.user_b_id,f.status)=(least(p_actor,captain),greatest(p_actor,captain),'active') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 IF (SELECT c.week<>week_ OR c.weekly_closed FROM farm_v2_terrace.week_clock_v1(clock_timestamp()) c)
 THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j
      WHERE (j.week,j.actor_id,j.team_id)=(week_,p_actor,p_team))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
      WHERE (s.week,s.occupant_id,s.team_id)=(week_,p_actor,p_team))
 THEN RETURN jsonb_build_object('status','already_member_or_used'); END IF;
 SELECT lane INTO lane_ FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j
         WHERE (j.week,j.actor_id,j.lane)=(week_,p_actor,g.lane))
    AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
         WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(week_,p_actor,g.lane))
  ORDER BY lane LIMIT 1;
 IF lane_ IS NULL THEN RETURN jsonb_build_object('status','team_limit'); END IF;
 SELECT s.seat_no INTO seat_ FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id)=(week_,p_team) AND s.occupant_id IS NULL
  ORDER BY s.seat_no LIMIT 1 FOR UPDATE;
 IF seat_ IS NULL THEN RETURN jsonb_build_object('status','team_full'); END IF;
 member_at:=clock_timestamp();
 UPDATE farm_v2_terrace.team_seats_v1 s SET occupant_id=p_actor,occupant_team_lane=lane_,seated_at=member_at
  WHERE (s.week,s.team_id,s.seat_no)=(week_,p_team,seat_) AND s.occupant_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_ADMISSION_SEAT_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no)
 VALUES(p_actor,p_request,week_,p_team,lane_,seat_);
 RETURN jsonb_build_object('status','joined','teamId',p_team,'week',week_,'seat',seat_);
END $join$;
REVOKE ALL ON FUNCTION farm_v2_terrace.join_direct_friend_team_v1(uuid,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.join_direct_friend_team_v1(uuid,uuid,text,uuid) TO farm_v2_runtime;
COMMIT;
