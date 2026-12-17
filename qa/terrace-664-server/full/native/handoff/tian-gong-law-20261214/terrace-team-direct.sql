-- Approved search admission: mutual friendship with the current captain.
-- Disposable PostgreSQL proof only. No user authentication, real friendship or production migration.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regprocedure('farm_v2_terrace.law_join_at(uuid,uuid,timestamp with time zone)') IS NULL
 OR to_regclass('farm_v2_terrace.team_match_fixture_relationships') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('farm_v2_terrace.team_match_receipts')
    AND attname='request_kind' AND NOT attisdropped)
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_TEAM_DIRECT_SYNTHETIC_ONLY'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.direct_friend_team_can_join_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(current_setting('farm_v2.terrace_isolated',true)='synthetic-proof-only'
  AND current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet AND isfinite(p_at)
  AND EXISTS (
   SELECT 1 FROM farm_v2_terrace.clock_at(CASE WHEN isfinite(p_at) THEN p_at END) c
   JOIN farm_v2_terrace.week_runs w ON w.week_key=c.week_key AND w.sealed
   JOIN farm_v2_terrace.team_match_fixture_profiles p ON p.team_id=w.team_id AND p.week_key=w.week_key
   JOIN farm_v2_terrace.members m ON m.team_id=p.team_id AND m.week_key=p.week_key AND m.actor_id=p.captain_id
   JOIN farm_v2_terrace.team_match_fixture_relationships f ON f.left_id=least(p_actor,p.captain_id)
       AND f.right_id=greatest(p_actor,p.captain_id) AND f.status='active'
   WHERE c.opens AND w.team_id=p_team AND p.captain_id<>p_actor AND m.active AND m.joined_at<=p_at
   AND (SELECT count(*) FROM farm_v2_terrace.members own WHERE own.week_key=c.week_key AND own.actor_id=p_actor)<3
   AND EXISTS(SELECT 1 FROM farm_v2_terrace.law_seats seat WHERE seat.team_id=w.team_id AND seat.week_key=w.week_key AND seat.seat_no=1 AND seat.occupant=p.captain_id AND seat.occupied_at<=p_at)
   AND NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members own WHERE own.team_id=w.team_id AND own.week_key=c.week_key AND own.actor_id=p_actor)
   AND (SELECT count(*) FROM farm_v2_terrace.members active WHERE active.team_id=w.team_id AND active.week_key=c.week_key AND active.active)<50
  ),false);
$$;

CREATE FUNCTION farm_v2_terrace.direct_friend_team_join_at(p_team uuid,p_actor uuid,p_request uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; previous farm_v2_terrace.team_match_receipts%ROWTYPE; captain uuid; apply_status text; answer jsonb;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
  OR extract(isodow FROM p_week)<>1 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 -- Same request/actor lock namespace as random matching; one receipt across modes.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/match-request/'||p_actor::text||'/'||p_request::text,0));
 SELECT * INTO previous FROM farm_v2_terrace.team_match_receipts WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF previous.request_kind<>'direct_friend' OR previous.team_id<>p_team OR previous.week_key<>p_week
   THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN previous.receipt;
 END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF p_week<> c.week_key THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||(p_week-date '2000-01-01')::text,0));
 SELECT p.captain_id INTO captain FROM farm_v2_terrace.week_runs w JOIN farm_v2_terrace.team_match_fixture_profiles p USING(team_id,week_key)
 WHERE w.team_id=p_team AND w.week_key=p_week AND w.sealed FOR UPDATE OF w,p;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','team_unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.members WHERE actor_id=p_actor AND week_key=p_week AND team_id=p_team) THEN
  RETURN jsonb_build_object('status','already_joined');
 END IF;
 PERFORM 1 FROM farm_v2_terrace.members m WHERE m.team_id=p_team AND m.week_key=p_week AND
  m.actor_id=captain AND m.active AND m.joined_at<=p_at FOR SHARE;
 IF NOT FOUND OR captain=p_actor OR NOT EXISTS(SELECT 1 FROM farm_v2_terrace.law_seats seat
     WHERE seat.team_id=p_team AND seat.week_key=p_week AND seat.seat_no=1 AND seat.occupant=captain AND seat.occupied_at<=p_at)
 THEN RETURN jsonb_build_object('status','team_unavailable'); END IF;
 -- Lock the private, reciprocal relationship until the membership receipt commits.
 -- Rank, random eligibility, and friend capacity are not direct-join conditions.
 PERFORM 1 FROM farm_v2_terrace.team_match_fixture_relationships f
  WHERE f.left_id=least(p_actor,captain) AND f.right_id=greatest(p_actor,captain) AND f.status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','mutual_friend_required'); END IF;
 apply_status:=farm_v2_terrace.law_join_at(p_team,p_actor,p_at);
 IF apply_status<>'ok' THEN RETURN jsonb_build_object('status',apply_status); END IF;
 answer:=jsonb_build_object('status','ok','team_id',p_team,'week_key',p_week,'friendship','existing','can_retain_this_week',true);
 INSERT INTO farm_v2_terrace.team_match_receipts(actor_id,request_id,team_id,week_key,joined_at,receipt,original_captain_id,request_kind)
 VALUES(p_actor,p_request,p_team,p_week,p_at,answer,captain,'direct_friend');
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.direct_friend_team_can_join_at(uuid,uuid,timestamptz),
 farm_v2_terrace.direct_friend_team_join_at(uuid,uuid,uuid,date,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
