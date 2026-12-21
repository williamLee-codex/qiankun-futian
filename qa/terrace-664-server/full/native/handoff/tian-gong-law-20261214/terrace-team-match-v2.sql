-- Synthetic PostgreSQL proof; no production/Core rows or player API parameters.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.members') IS NULL
 OR to_regclass('farm_v2_terrace.week_runs') IS NULL
 OR to_regprocedure('farm_v2_terrace.law_join_at(uuid,uuid,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_TEAM_MATCH_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.team_match_fixture_profiles(
 team_id uuid NOT NULL,week_key date NOT NULL,captain_id uuid NOT NULL,name_deed boolean NOT NULL,
 accepts_strangers boolean NOT NULL DEFAULT false, PRIMARY KEY(team_id,week_key),
 FOREIGN KEY(team_id,week_key,captain_id) REFERENCES farm_v2_terrace.members
);
-- Trusted synthetic records stand in for the existing Core capacity/relationship boundary.
-- Never derive the open slots from a browser number, 混沌晶華, or an assumed default.
CREATE TABLE farm_v2_terrace.team_match_fixture_capacities(
 actor_id uuid PRIMARY KEY, checked_limit int NOT NULL CHECK(checked_limit>=0)
);
CREATE TABLE farm_v2_terrace.team_match_fixture_relationships(
 left_id uuid NOT NULL REFERENCES farm_v2_terrace.team_match_fixture_capacities,
 right_id uuid NOT NULL REFERENCES farm_v2_terrace.team_match_fixture_capacities,
 status text NOT NULL CHECK(status IN ('active','blocked')),
 PRIMARY KEY(left_id,right_id), CHECK(left_id<right_id)
);
CREATE INDEX terrace_match_rel_right ON farm_v2_terrace.team_match_fixture_relationships(right_id);
CREATE TABLE farm_v2_terrace.team_match_receipts(
 actor_id uuid NOT NULL,request_id uuid NOT NULL,team_id uuid NOT NULL,week_key date NOT NULL,
 joined_at timestamptz NOT NULL CHECK(isfinite(joined_at)),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 original_captain_id uuid,
 request_kind text NOT NULL DEFAULT 'random' CHECK (request_kind IN ('random','direct_friend')),
 PRIMARY KEY(actor_id,request_id), FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members,
 FOREIGN KEY(team_id,week_key,original_captain_id) REFERENCES farm_v2_terrace.members
);
ALTER TABLE farm_v2_terrace.team_match_fixture_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_match_fixture_capacities ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_match_fixture_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_match_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.team_match_fixture_profiles,farm_v2_terrace.team_match_fixture_capacities,
 farm_v2_terrace.team_match_fixture_relationships,farm_v2_terrace.team_match_receipts FROM PUBLIC,anon,authenticated;

CREATE FUNCTION farm_v2_terrace.random_team_match_at(p_actor uuid,p_request uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; chosen record; answer jsonb; saved_kind text; relation_status text; friend_outcome text;
 actor_limit int; captain_limit int; actor_count int; captain_count int; apply_status text;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 -- Idempotency across week replays uses the actor/request identity, never a new slot.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/match-request/'||p_actor::text||'/'||p_request::text,0));
 SELECT m.receipt,m.request_kind INTO answer,saved_kind FROM farm_v2_terrace.team_match_receipts m WHERE m.actor_id=p_actor AND m.request_id=p_request;
 IF FOUND THEN RETURN CASE WHEN saved_kind='random' THEN answer ELSE jsonb_build_object('status','request_conflict') END; END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 -- Same lock namespace as the already-authorized core join primitive.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||
    (c.week_key-date '2000-01-01')::text,0));
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE week_key=c.week_key AND actor_id=p_actor)>=3
 THEN RETURN jsonb_build_object('status','weekly_team_limit'); END IF;
 IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.team_match_fixture_capacities WHERE actor_id=p_actor)
 THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
 -- Deterministic lock order; coarse locking is intentional for this small isolated proof.
 PERFORM w.team_id FROM farm_v2_terrace.week_runs w JOIN farm_v2_terrace.team_match_fixture_profiles p USING(team_id,week_key)
 WHERE w.sealed AND p.accepts_strangers AND w.week_key=c.week_key ORDER BY w.team_id FOR UPDATE OF w,p;
 SELECT p.team_id,p.captain_id INTO chosen
 FROM farm_v2_terrace.team_match_fixture_profiles p
 JOIN farm_v2_terrace.week_runs w USING(team_id,week_key)
 JOIN farm_v2_terrace.members cap ON cap.team_id=p.team_id AND cap.week_key=p.week_key AND cap.actor_id=p.captain_id
 JOIN farm_v2_terrace.team_match_fixture_capacities verified ON verified.actor_id=p.captain_id
 CROSS JOIN LATERAL(
  SELECT count(*) n FROM farm_v2_terrace.members m WHERE m.team_id=p.team_id AND m.week_key=p.week_key AND m.active
 ) roster
 WHERE w.sealed AND p.accepts_strangers AND p.week_key=c.week_key AND p.captain_id<>p_actor
   AND EXISTS(SELECT 1 FROM farm_v2_terrace.law_seats seat WHERE seat.team_id=w.team_id AND seat.week_key=w.week_key AND seat.seat_no=1 AND seat.occupant=p.captain_id AND seat.occupied_at<=p_at)
   AND cap.active AND cap.joined_at<=p_at AND roster.n BETWEEN CASE WHEN p.name_deed THEN 1 ELSE 2 END AND 49
   AND NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members m WHERE m.team_id=p.team_id AND m.week_key=p.week_key AND m.actor_id=p_actor)
   AND NOT EXISTS(SELECT 1 FROM farm_v2_terrace.team_match_fixture_relationships r
      WHERE r.left_id=least(p_actor,p.captain_id) AND r.right_id=greatest(p_actor,p.captain_id) AND r.status='blocked')
 ORDER BY p.name_deed DESC,roster.n,random(),p.team_id LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 -- Both synthetic capacities are locked canonically to serialize the last free friendship seat.
 PERFORM actor_id FROM farm_v2_terrace.team_match_fixture_capacities f
 WHERE f.actor_id IN(p_actor,chosen.captain_id) ORDER BY actor_id FOR UPDATE;
 SELECT checked_limit INTO actor_limit FROM farm_v2_terrace.team_match_fixture_capacities WHERE actor_id=p_actor;
 SELECT checked_limit INTO captain_limit FROM farm_v2_terrace.team_match_fixture_capacities WHERE actor_id=chosen.captain_id;
 IF actor_limit IS NULL OR captain_limit IS NULL THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
 SELECT status INTO relation_status FROM farm_v2_terrace.team_match_fixture_relationships
 WHERE left_id=least(p_actor,chosen.captain_id) AND right_id=greatest(p_actor,chosen.captain_id) FOR UPDATE;
 IF relation_status='blocked' THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 apply_status:=farm_v2_terrace.law_join_at(chosen.team_id,p_actor,p_at);
 IF apply_status<>'ok' THEN RETURN jsonb_build_object('status',apply_status); END IF;
 IF relation_status='active' THEN friend_outcome:='existing';
 ELSE
  SELECT count(*) INTO actor_count FROM farm_v2_terrace.team_match_fixture_relationships
  WHERE status='active' AND p_actor IN(left_id,right_id);
  SELECT count(*) INTO captain_count FROM farm_v2_terrace.team_match_fixture_relationships
  WHERE status='active' AND chosen.captain_id IN(left_id,right_id);
  IF actor_count<actor_limit AND captain_count<captain_limit THEN
   INSERT INTO farm_v2_terrace.team_match_fixture_relationships VALUES
   (least(p_actor,chosen.captain_id),greatest(p_actor,chosen.captain_id),'active');
   friend_outcome:='created';
  ELSE friend_outcome:='capacity_full';
  END IF;
 END IF;
 answer:=jsonb_build_object('status','ok','team_id',chosen.team_id,'week_key',c.week_key,
  'friendship',friend_outcome,'can_retain_this_week',friend_outcome <> 'capacity_full');
 INSERT INTO farm_v2_terrace.team_match_receipts(actor_id,request_id,team_id,week_key,joined_at,receipt,original_captain_id,request_kind)
 VALUES(p_actor,p_request,chosen.team_id,c.week_key,p_at,answer,chosen.captain_id,'random');
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.random_team_match_at(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
