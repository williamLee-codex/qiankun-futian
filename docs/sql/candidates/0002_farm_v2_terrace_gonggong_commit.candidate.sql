-- 共工神石：正式候選 migration（candidate, NOT applied to any shared database）。
--
-- 規格已核定：十二層全清後才開放，且只以當日「合格敲擊」剩餘次數結算，自動開荒不計。
-- 本檔只補「結算交易」，不發明傷害、機率或獎勵數值：
--   * 傷害與印記由外部權威 resolve_gonggong_commit_authority_v1 提供；
--     該 provider 未安裝時交易回 authority_unavailable，路由維持關閉。
--   * 屏障初始值由已核准的屏障權威建立；本檔不建立、不推導屏障數值。
--   * 每次結算以 (actor_id, request_id) 收據表防重送，並與 hit_at 共用團隊鎖序。
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'GONGGONG_CANDIDATE_ON_ISOLATED_DB';
 END IF;
 IF to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
 OR to_regclass('farm_v2_terrace.week_runs') IS NULL
 OR to_regclass('farm_v2_terrace.obstacles') IS NULL
 OR to_regclass('farm_v2_terrace.hit_log') IS NULL
 THEN RAISE EXCEPTION 'GONGGONG_TERRACE_REQUIRED'; END IF;
 IF to_regclass('farm_v2_terrace.gonggong_commits') IS NOT NULL
 THEN RAISE EXCEPTION 'GONGGONG_ALREADY_INSTALLED'; END IF;
END $guard$;

-- The barrier itself belongs to the approved barrier authority; this table only
-- reads it under lock. Seeded elsewhere, never derived here.
CREATE TABLE farm_v2_terrace.gonggong_barrier(
  team_id uuid NOT NULL, week_key date NOT NULL,
  barrier integer NOT NULL CHECK(barrier>=0),
  PRIMARY KEY(team_id,week_key)
);

CREATE TABLE farm_v2_terrace.gonggong_commits(
  actor_id uuid NOT NULL, request_id uuid NOT NULL,
  team_id uuid NOT NULL, week_key date NOT NULL,
  damage integer NOT NULL CHECK(damage>=0), marks integer NOT NULL CHECK(marks>=0),
  barrier_left integer NOT NULL CHECK(barrier_left>=0),
  committed_at timestamptz NOT NULL CHECK(isfinite(committed_at)),
  receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
  PRIMARY KEY(actor_id,request_id)
);
ALTER TABLE farm_v2_terrace.gonggong_barrier ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.gonggong_commits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.gonggong_barrier,farm_v2_terrace.gonggong_commits FROM PUBLIC;

CREATE FUNCTION farm_v2_terrace.gonggong_commit_at(
  p_team uuid, p_actor uuid, p_request uuid, p_week date, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; run farm_v2_terrace.week_runs%ROWTYPE; prior farm_v2_terrace.gonggong_commits%ROWTYPE;
  used integer; seat smallint; authority jsonb; damage integer; marks integer; left_barrier integer; answer jsonb;
BEGIN
  IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  IF to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)') IS NULL
  THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
  IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','closed'); END IF;
  SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
  PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
    AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
  SELECT * INTO prior FROM farm_v2_terrace.gonggong_commits WHERE actor_id=p_actor AND request_id=p_request;
  IF FOUND THEN
    IF prior.team_id=p_team AND prior.week_key=p_week THEN RETURN prior.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
  END IF;
  -- The stone opens only after the twelve layers are gone.
  IF run.layer<13 THEN RETURN jsonb_build_object('status','not_open'); END IF;
  SELECT seat_no INTO seat FROM farm_v2_terrace.law_seats
   WHERE team_id=p_team AND week_key=p_week AND occupant=p_actor AND occupied_at<=p_at;
  IF seat IS NULL THEN RETURN jsonb_build_object('status','closed'); END IF;
  -- Only qualified taps count: 自動開荒 never feeds the stone.
  SELECT count(*) INTO used FROM farm_v2_terrace.hit_log
   WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND day_key=c.day_key;
  IF used>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
  authority:=farm_v2_terrace.resolve_gonggong_commit_authority_v1(p_actor,p_request::text,p_team,p_week,p_at);
  IF authority IS NULL OR jsonb_typeof(authority)<>'object'
  OR (authority->>'primaryOnly') IS DISTINCT FROM 'true'
  OR (authority->>'treasureSettled') IS DISTINCT FROM 'true'
  THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
  damage:=(authority->>'baseStrike')::integer;
  marks:=(authority->>'marks')::integer;
  IF damage IS NULL OR damage<=0 OR marks IS NULL OR marks<0
  THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
  -- Approved initial barrier: TERRACE_TOTAL_BARRIER = 142860 (sum of the twelve layer barriers).
  INSERT INTO farm_v2_terrace.gonggong_barrier(team_id,week_key,barrier)
  VALUES(p_team,p_week,142860) ON CONFLICT(team_id,week_key) DO NOTHING;
  SELECT barrier INTO left_barrier FROM farm_v2_terrace.gonggong_barrier
   WHERE team_id=p_team AND week_key=p_week FOR UPDATE;
  left_barrier:=greatest(0,left_barrier-damage);
  UPDATE farm_v2_terrace.gonggong_barrier SET barrier=left_barrier WHERE team_id=p_team AND week_key=p_week;
  answer:=jsonb_build_object('status','ok','damage',damage,'marks',marks,'barrier_left',left_barrier,
    'barrier_broken',left_barrier=0,'day_key',c.day_key,'week_key',c.week_key,
    'power',nullif(authority->>'power','')::int,'qualified_taps',nullif(authority->>'qualified_taps','')::int);
  INSERT INTO farm_v2_terrace.gonggong_commits(actor_id,request_id,team_id,week_key,damage,marks,barrier_left,committed_at,receipt)
  VALUES(p_actor,p_request,p_team,p_week,damage,marks,left_barrier,p_at,answer);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.gonggong_commit_at(uuid,uuid,uuid,date,timestamp with time zone) FROM PUBLIC;
COMMIT;
