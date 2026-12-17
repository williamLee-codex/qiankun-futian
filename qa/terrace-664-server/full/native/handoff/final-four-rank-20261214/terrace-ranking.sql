-- Synthetic base-receipt rankings only; not a migration or official complete leaderboard.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.members') IS NULL
 OR to_regclass('farm_v2_terrace.hit_log') IS NULL
 OR to_regclass('farm_v2_terrace.hud_team_fixture_profiles') IS NULL
 OR to_regclass('farm_v2_terrace.event_interactions') IS NULL
 OR to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_RANK_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.rank_actor_fixture_profiles(
 actor_id uuid PRIMARY KEY, nickname text NOT NULL CHECK(nickname<>''), avatar_key text
);
CREATE TABLE farm_v2_terrace.rank_week_snapshots(
 week_key date PRIMARY KEY CHECK(extract(isodow FROM week_key)=1),
 cutoff_at timestamptz NOT NULL CHECK(isfinite(cutoff_at)),
 frozen_basis jsonb NOT NULL CHECK(jsonb_typeof(frozen_basis)='object')
);
ALTER TABLE farm_v2_terrace.rank_actor_fixture_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.rank_week_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.rank_actor_fixture_profiles,farm_v2_terrace.rank_week_snapshots FROM PUBLIC,anon,authenticated;
CREATE FUNCTION farm_v2_terrace.terrace_rank_isolated() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(current_setting('farm_v2.terrace_isolated',true)='synthetic-proof-only'
   AND current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet,false);
$$;
CREATE FUNCTION farm_v2_terrace.terrace_rank_basis_at(p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE start_at timestamptz; cutoff_at timestamptz; basis jsonb;
BEGIN
 IF NOT farm_v2_terrace.terrace_rank_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 start_at:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';
 cutoff_at:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.members m WHERE m.week_key=p_week AND m.joined_at<=p_at
            GROUP BY m.actor_id HAVING count(*)>3)
 OR EXISTS (
  SELECT 1 FROM farm_v2_terrace.hit_log h WHERE h.week_key=p_week AND h.occurred_at<=p_at
  AND (h.occurred_at<start_at OR h.occurred_at>=cutoff_at
   OR h.receipt->>'status' IS DISTINCT FROM 'ok'
   OR jsonb_typeof(h.receipt->'marks') IS DISTINCT FROM 'number'
   OR h.receipt->>'marks' IS DISTINCT FROM h.marks::text
   OR h.receipt->>'layer' IS DISTINCT FROM h.layer::text
   OR h.receipt->>'slot' IS DISTINCT FROM h.slot::text
   OR jsonb_typeof(h.receipt->'damage') IS DISTINCT FROM 'number'
   OR h.receipt->>'damage' IS DISTINCT FROM (CASE WHEN h.layer=13 THEN '0' ELSE '1' END)
   OR (h.layer=13 AND h.slot<>1))
 ) THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 IF EXISTS (
   SELECT 1 FROM farm_v2_terrace.week_runs w
   LEFT JOIN LATERAL (SELECT count(*) n FROM farm_v2_terrace.hit_log h WHERE h.team_id=w.team_id AND h.week_key=w.week_key
      AND h.layer BETWEEN 1 AND 12 AND h.occurred_at>=start_at AND h.occurred_at<cutoff_at AND h.occurred_at<=p_at) s ON true
   WHERE w.week_key=p_week AND w.sealed AND (w.effective_progress<>s.n OR s.n>735)
 ) THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 WITH credits AS (
   SELECT h.* FROM farm_v2_terrace.hit_log h JOIN farm_v2_terrace.week_runs w USING(team_id,week_key)
   WHERE h.week_key=p_week AND w.sealed AND h.occurred_at>=start_at AND h.occurred_at<cutoff_at AND h.occurred_at<=p_at
 ), membership AS (
   SELECT m.* FROM farm_v2_terrace.members m WHERE m.week_key=p_week AND m.joined_at<cutoff_at AND m.joined_at<=p_at
 ), mine_lookup AS (
   SELECT actor_id,jsonb_agg(team_id ORDER BY team_id) team_ids FROM membership GROUP BY actor_id
 ), team_data AS (
   SELECT w.team_id,p.name,p.badge,member_count.n AS member_count,course.score,course.attained_at
   FROM farm_v2_terrace.week_runs w LEFT JOIN farm_v2_terrace.hud_team_fixture_profiles p USING(team_id,week_key)
   CROSS JOIN LATERAL(SELECT count(*) n FROM membership m WHERE m.team_id=w.team_id AND m.active) member_count
   CROSS JOIN LATERAL(SELECT count(*) score,max(c.occurred_at) attained_at FROM credits c WHERE c.team_id=w.team_id AND c.layer BETWEEN 1 AND 12) course
   WHERE w.week_key=p_week AND w.sealed
 ), team_ranks AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.*,NULL::text reward FROM team_data t
 ), individual_data AS (
   SELECT c.actor_id AS player_id,profile.nickname,profile.avatar_key,sum(c.marks) score,max(c.occurred_at) attained_at,
     jsonb_array_length(l.team_ids) team_count
   FROM credits c JOIN mine_lookup l USING(actor_id)
   LEFT JOIN farm_v2_terrace.rank_actor_fixture_profiles profile USING(actor_id)
   GROUP BY c.actor_id,profile.nickname,profile.avatar_key,l.team_ids
 ), individual_ranks AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.*,NULL::text reward FROM individual_data t
 )
 SELECT jsonb_build_object('status','ok','team',coalesce((SELECT jsonb_agg(t ORDER BY place,team_id) FROM team_ranks t),'[]'::jsonb),
 'personal',coalesce((SELECT jsonb_agg(t ORDER BY place,player_id) FROM individual_ranks t),'[]'::jsonb),
 'own_team_ids',coalesce((SELECT jsonb_object_agg(actor_id,team_ids) FROM mine_lookup),'{}'::jsonb),
 'pending_events',(SELECT count(*) FROM farm_v2_terrace.event_interactions e WHERE e.week_key=p_week
    AND e.occurred_at>=start_at AND e.occurred_at<cutoff_at AND e.occurred_at<=p_at AND e.receipt->>'status'='pending')) INTO basis;
 RETURN basis;
END $$;
CREATE FUNCTION farm_v2_terrace.terrace_rank_read_at(p_actor uuid,p_board text,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE cutoff timestamptz; starts timestamptz; basis jsonb; rows jsonb; mine jsonb; is_settled boolean;
BEGIN
 IF NOT farm_v2_terrace.terrace_rank_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_board IS NULL OR p_board NOT IN ('team','personal') OR p_week IS NULL OR NOT isfinite(p_week)
 OR extract(isodow FROM p_week)<>1 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 starts:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';
 cutoff:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF p_at<starts THEN RETURN jsonb_build_object('status','not_open'); END IF;
 is_settled:=p_at>=cutoff;
 IF is_settled THEN
  SELECT frozen_basis INTO basis FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=p_week;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','pending_settlement'); END IF;
 ELSE basis:=farm_v2_terrace.terrace_rank_basis_at(p_week,p_at); END IF;
 IF basis->>'status'<>'ok' THEN RETURN basis; END IF;
 rows:=basis->p_board;
 SELECT coalesce(jsonb_agg(e.row ORDER BY e.pos),'[]'::jsonb) INTO mine FROM jsonb_array_elements(rows) WITH ORDINALITY e(row,pos)
 WHERE (p_board='personal' AND e.row->>'player_id'=p_actor::text)
 OR (p_board='team' AND (basis->'own_team_ids'->p_actor::text) ? (e.row->>'team_id'));
 RETURN jsonb_build_object('status','ok','week_key',p_week,'settled',is_settled,'cutoff_at',cutoff,'rows',rows,'mine',mine,
 'mode','confirmed_base_only','official_ready',false,'event_treasure_complete',false,'pending_events',basis->'pending_events','reward',NULL);
END $$;
CREATE FUNCTION farm_v2_terrace.terrace_rank_settle_at(p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE cutoff timestamptz; basis jsonb;
BEGIN
 IF NOT farm_v2_terrace.terrace_rank_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 cutoff:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF p_at<cutoff THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/rank/'||(p_week-date '2000-01-01')::text,0));
 SELECT frozen_basis INTO basis FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=p_week;
 IF NOT FOUND THEN
   -- Active membership and display fixtures are not versioned; do not reconstruct an unknown cutoff.
   IF p_at<>cutoff THEN RETURN jsonb_build_object('status','historical_inputs_unavailable'); END IF;
   basis:=farm_v2_terrace.terrace_rank_basis_at(p_week,cutoff);
   IF basis->>'status'<>'ok' THEN RETURN basis; END IF;
   INSERT INTO farm_v2_terrace.rank_week_snapshots VALUES(p_week,cutoff,basis);
 END IF;
 RETURN jsonb_build_object('status','ok','week_key',p_week,'cutoff_at',cutoff,
  'mode','confirmed_base_only','official_ready',false,'reward',NULL);
END $$;
CREATE FUNCTION farm_v2_terrace.terrace_rank_history_at(p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT farm_v2_terrace.terrace_rank_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 RETURN jsonb_build_object('status','ok','mode','confirmed_base_only','official_ready',false,'weeks',
  coalesce((SELECT jsonb_agg(jsonb_build_object('week_key',week_key,'cutoff_at',cutoff_at) ORDER BY week_key DESC)
   FROM farm_v2_terrace.rank_week_snapshots WHERE cutoff_at<=p_at),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.terrace_rank_isolated(),farm_v2_terrace.terrace_rank_basis_at(date,timestamptz),
 farm_v2_terrace.terrace_rank_read_at(uuid,text,date,timestamptz),farm_v2_terrace.terrace_rank_settle_at(date,timestamptz),farm_v2_terrace.terrace_rank_history_at(uuid,timestamptz)
 FROM PUBLIC,anon,authenticated;
COMMIT;
