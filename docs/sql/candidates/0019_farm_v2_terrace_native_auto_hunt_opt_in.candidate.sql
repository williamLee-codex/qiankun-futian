-- Native per-seat opt-in for paid auto hunt. This does not schedule or settle strikes.
BEGIN;
DO $gate$
BEGIN
 IF to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_OPT_IN_AUTHORITY_REQUIRED'; END IF;
END $gate$;
CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.auto_hunt_run_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hunt_run_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1 (
 week date NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
 seated_at timestamptz NOT NULL CHECK(isfinite(seated_at)),
 enabled boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
 PRIMARY KEY(week,team_id,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.auto_hunt_opt_in_receipt_v1 (
 actor_id uuid NOT NULL, request_id text NOT NULL, week date NOT NULL, team_id uuid NOT NULL,
 seated_at timestamptz NOT NULL, enabled boolean NOT NULL, revision int NOT NULL,
 PRIMARY KEY(actor_id,request_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hunt_opt_in_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hunt_team_opt_in_v1,farm_v2_terrace.auto_hunt_opt_in_receipt_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,
 p_seated_at timestamptz,p_enable boolean,p_expected_revision int
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $app$
DECLARE r farm_v2_terrace.auto_hunt_opt_in_receipt_v1%ROWTYPE; cur int; t timestamptz;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) OR p_enable IS NULL
 OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/auto','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO r FROM farm_v2_terrace.auto_hunt_opt_in_receipt_v1 WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF (r.week,r.team_id,r.seated_at,r.enabled,r.revision)
  IS DISTINCT FROM (p_week,p_team,p_seated_at,p_enable,p_expected_revision+1)
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','ok','enabled',r.enabled,'revision',r.revision,'replayed',true);
 END IF;
 -- Same team lock used by the native strike, so a future worker must check
 -- opt-in behind this lock before consuming any quota.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 t:=clock_timestamp();
 IF p_enable AND (p_seated_at>t OR NOT EXISTS (
   SELECT FROM farm_v2_terrace.week_clock_v1(t) c WHERE c.week=p_week AND NOT c.weekly_closed))
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 -- Disabling is always permitted for the same seat tenure, independent
 -- of availability of the purchase authority or the scheduling window.
 IF p_enable THEN
  PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
  PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 e WHERE e.actor_id=p_actor FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 END IF;
 SELECT revision INTO cur FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,p_seated_at);
 IF coalesce(cur,0)<>p_expected_revision THEN RETURN jsonb_build_object('status','revision_conflict'); END IF;
 INSERT INTO farm_v2_terrace.auto_hunt_team_opt_in_v1 VALUES(p_week,p_team,p_actor,p_seated_at,p_enable,p_expected_revision+1)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE SET
 seated_at=excluded.seated_at,enabled=excluded.enabled,revision=excluded.revision;
 INSERT INTO farm_v2_terrace.auto_hunt_opt_in_receipt_v1 VALUES
 (p_actor,p_request,p_week,p_team,p_seated_at,p_enable,p_expected_revision+1);
 RETURN jsonb_build_object('status','ok','enabled',p_enable,'revision',p_expected_revision+1);
END $app$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
