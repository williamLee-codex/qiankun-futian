-- 自動開荒正式權益與玩家啟停：正式候選 migration（candidate, NOT applied to any shared database）。
--
-- 不新增付費門檻：資格列由既有權益流程寫入（本檔不判斷付費），本檔只提供
-- 資料表、玩家啟停開關與唯讀狀態。每日額度與併發仍由既有 auto_hit_run_at 決定。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'AUTO_HUNT_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF to_regprocedure('farm_v2_terrace.auto_hit_run_at(uuid,uuid,date,jsonb,timestamp with time zone)') IS NULL
 OR to_regclass('public.farm_v2_player_state') IS NULL
 THEN RAISE EXCEPTION 'AUTO_HUNT_PREREQUISITE_MISSING'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS farm_v2_terrace.auto_hit_entitlement(
  actor_id uuid PRIMARY KEY,
  granted_at timestamptz NOT NULL CHECK(isfinite(granted_at))
);
CREATE TABLE IF NOT EXISTS farm_v2_terrace.auto_hit_opt_in(
  team_id uuid NOT NULL, actor_id uuid NOT NULL, enabled boolean NOT NULL,
  PRIMARY KEY(team_id,actor_id)
);
ALTER TABLE farm_v2_terrace.auto_hit_entitlement ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hit_opt_in ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.auto_hit_entitlement,farm_v2_terrace.auto_hit_opt_in FROM PUBLIC;

-- The player owns this switch; it never grants the entitlement itself.
CREATE OR REPLACE FUNCTION farm_v2_terrace.auto_hunt_set_opt_in_at(
  p_actor uuid, p_team uuid, p_week date, p_enabled boolean, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; answer jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_enabled IS NULL OR p_at IS NULL
   OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week OR NOT c.opens THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
   AND actor_id=p_actor AND active AND joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 IF p_enabled AND NOT EXISTS(
   SELECT 1 FROM farm_v2_terrace.auto_hit_entitlement e
   WHERE e.actor_id=p_actor AND e.granted_at<=p_at
 ) THEN
   RETURN jsonb_build_object('status','not_entitled');
 END IF;
 INSERT INTO farm_v2_terrace.auto_hit_opt_in(team_id,actor_id,enabled)
 VALUES(p_team,p_actor,p_enabled)
 ON CONFLICT(team_id,actor_id) DO UPDATE SET enabled=excluded.enabled;
 answer:=farm_v2_terrace.auto_hunt_status_at(p_actor,p_team,p_week,p_at);
 RETURN answer;
END $$;

CREATE OR REPLACE FUNCTION farm_v2_terrace.auto_hunt_status_at(
  p_actor uuid, p_team uuid, p_week date, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('status','ok',
   'entitled',EXISTS(SELECT 1 FROM farm_v2_terrace.auto_hit_entitlement e
     WHERE e.actor_id=p_actor AND e.granted_at<=p_at),
   'enabled',coalesce((SELECT o.enabled FROM farm_v2_terrace.auto_hit_opt_in o
     WHERE o.team_id=p_team AND o.actor_id=p_actor),false),
   'runs_today',(SELECT count(*) FROM farm_v2_terrace.auto_hit_runs r
     WHERE r.team_id=p_team AND r.actor_id=p_actor AND r.day_key=(SELECT c.day_key FROM farm_v2_terrace.clock_at(p_at) c)));
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.auto_hunt_set_opt_in_at(uuid,uuid,date,boolean,timestamp with time zone),
  farm_v2_terrace.auto_hunt_status_at(uuid,uuid,date,timestamp with time zone) FROM PUBLIC;
COMMIT;
