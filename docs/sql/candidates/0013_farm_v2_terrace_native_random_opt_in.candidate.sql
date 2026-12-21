-- Closed candidate only: no HTTP mount, no random allocation or friendship writes.
BEGIN;
DO $guard$
BEGIN
 IF to_regclass('farm_v2_terrace.team_weeks_v1') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.week_clock_v1(timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_OPT_IN_AUTHORITY_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.random_opt_in_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.random_opt_in_gate_v1(singleton) VALUES(true);
-- A future reader must join the current captain tuple including seated_at; stale rows are not opt-ins.
CREATE TABLE farm_v2_terrace.random_opt_in_v1(
 week date NOT NULL,team_id uuid NOT NULL,captain_id uuid NOT NULL,seated_at timestamptz NOT NULL CHECK(isfinite(seated_at)),
 enabled boolean NOT NULL,revision int NOT NULL CHECK(revision>0),
 PRIMARY KEY(week,team_id),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.random_opt_in_receipt_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,seated_at timestamptz NOT NULL,
 enabled boolean NOT NULL,expected_revision int NOT NULL,revision int NOT NULL,
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.random_opt_in_gate_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_opt_in_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_opt_in_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_opt_in_gate_v1,farm_v2_terrace.random_opt_in_v1,farm_v2_terrace.random_opt_in_receipt_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.set_random_opt_in_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_seated_at timestamptz,p_enabled boolean,p_expected_revision int
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $setter$
DECLARE old farm_v2_terrace.random_opt_in_receipt_v1%ROWTYPE; current_revision int; current_week date; closed boolean; now_ timestamptz;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) OR p_enabled IS NULL
 OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/random-opt-in','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO old FROM farm_v2_terrace.random_opt_in_receipt_v1 WHERE (actor_id,request_key)=(p_actor,p_request);
 IF FOUND THEN
  IF (old.week,old.team_id,old.seated_at,old.enabled,old.expected_revision)
   IS DISTINCT FROM (p_week,p_team,p_seated_at,p_enabled,p_expected_revision)
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','ok','enabled',old.enabled,'revision',old.revision);
 END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 s WHERE
  (s.week,s.team_id,s.role,s.role_ordinal,s.occupant_id,s.seated_at)=(p_week,p_team,'captain',1,p_actor,p_seated_at)
  FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','captain_required'); END IF;
 now_:=clock_timestamp();
 SELECT c.week,c.weekly_closed INTO current_week,closed FROM farm_v2_terrace.week_clock_v1(now_) c;
 IF current_week IS DISTINCT FROM p_week OR closed IS DISTINCT FROM false OR p_seated_at>now_
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT revision INTO current_revision FROM farm_v2_terrace.random_opt_in_v1
  WHERE (week,team_id,captain_id,seated_at)=(p_week,p_team,p_actor,p_seated_at);
 IF coalesce(current_revision,0)<>p_expected_revision THEN RETURN jsonb_build_object('status','revision_conflict'); END IF;
 INSERT INTO farm_v2_terrace.random_opt_in_v1 VALUES(p_week,p_team,p_actor,p_seated_at,p_enabled,p_expected_revision+1)
 ON CONFLICT(week,team_id) DO UPDATE
 SET captain_id=excluded.captain_id,seated_at=excluded.seated_at,enabled=excluded.enabled,revision=excluded.revision;
 INSERT INTO farm_v2_terrace.random_opt_in_receipt_v1
 VALUES(p_actor,p_request,p_week,p_team,p_seated_at,p_enabled,p_expected_revision,p_expected_revision+1);
 RETURN jsonb_build_object('status','ok','enabled',p_enabled,'revision',p_expected_revision+1);
END $setter$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;
COMMIT;
