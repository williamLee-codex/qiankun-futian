-- 建隊加入：正式候選 migration（candidate, NOT applied to any shared database）。
--
-- 由 qa/.../tian-gong-team-join-20261220/install.sql 整理而來，交易內容完全相同：
--   * 席位、週時鐘、每週三隊上限、關閉窗仍由 law_join_at 決定，未改寫任何規則；
--   * team_join_receipts(actor_id, request_id) 是唯一的防重送鎖；
--   * 外層函式 SECURITY INVOKER，權限不授予 PUBLIC / anon / authenticated。
--
-- 與 QA 版的差別只有守衛：QA 版要求隔離旗標（synthetic-proof-only），正式候選版
-- 改為「前置條件斷言」，因此在共享資料庫上缺少前置條件時一樣會中止，不會半套安裝。
-- 套用前必須由部署負責人確認 law_join_at 已是核准版本。
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'TERRACE_TEAM_JOIN_CANDIDATE_ON_ISOLATED_DB';
 END IF;
 IF to_regclass('farm_v2_terrace.law_seats') IS NULL
 OR to_regprocedure('farm_v2_terrace.law_join_at(uuid,uuid,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TEAM_JOIN_LAW_REQUIRED'; END IF;
 IF to_regclass('farm_v2_terrace.team_join_receipts') IS NOT NULL
 THEN RAISE EXCEPTION 'TERRACE_TEAM_JOIN_ALREADY_INSTALLED'; END IF;
END $guard$;

-- One row per (player, request id). The primary key is the anti-replay lock:
-- a resent command can never settle twice, and a resent command always returns
-- the receipt the first attempt produced.
CREATE TABLE farm_v2_terrace.team_join_receipts(
  actor_id uuid NOT NULL,
  request_id text NOT NULL,
  team_id uuid NOT NULL,
  week_key date NOT NULL,
  status text NOT NULL,
  seat_no smallint,
  settled_at timestamptz NOT NULL,
  CONSTRAINT team_join_receipts_pkey PRIMARY KEY(actor_id,request_id),
  CONSTRAINT team_join_receipts_request_id CHECK(request_id ~ '^[A-Za-z0-9._:-]{1,120}$'),
  CONSTRAINT team_join_receipts_status CHECK(status IN
    ('ok','already_joined','weekly_closed','weekly_team_limit','team_full','general_seats_full','unknown_team_week','unconfirmed')),
  CONSTRAINT team_join_receipts_seat CHECK((status='ok')=(seat_no IS NOT NULL))
);
REVOKE ALL ON farm_v2_terrace.team_join_receipts FROM PUBLIC;

CREATE FUNCTION farm_v2_terrace.team_join_request_at(
  p_team uuid, p_actor uuid, p_request_id text, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  prior farm_v2_terrace.team_join_receipts%ROWTYPE;
  c record; st text; seat smallint; receipt text;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RETURN jsonb_build_object('status','invalid_input','seat',NULL,'notice',''); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 -- Same namespace and key as law_join_at: a replay and a first attempt of the
 -- same player/week cannot interleave, so the receipt is written before any
 -- later attempt can look for one.
 PERFORM pg_advisory_xact_lock(hashtextextended(
   'farm_v2_terrace/join/'||p_actor::text||'/'||(c.week_key-date '2000-01-01')::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.team_join_receipts
   WHERE actor_id=p_actor AND request_id=p_request_id;
 IF FOUND THEN
   -- A request id is bound to the team it was first sent for. Reusing it for
   -- another team must not silently report the earlier seat.
   IF prior.team_id<>p_team THEN
     RETURN jsonb_build_object('status','unconfirmed','seat',NULL,'notice',''); END IF;
   RETURN jsonb_build_object('status',prior.status,'seat',prior.seat_no,'notice','');
 END IF;
 st:=farm_v2_terrace.law_join_at(p_team,p_actor,p_at);
 receipt:=CASE st
   WHEN 'ok' THEN 'ok'
   WHEN 'already_joined' THEN 'already_joined'
   WHEN 'weekly_closed' THEN 'weekly_closed'
   WHEN 'weekly_team_limit' THEN 'weekly_team_limit'
   WHEN 'team_full' THEN 'team_full'
   WHEN 'general_seats_full' THEN 'general_seats_full'
   WHEN 'unknown_team_week' THEN 'unknown_team_week'
   WHEN 'no_team_week' THEN 'unknown_team_week'
   ELSE 'unconfirmed' END;
 IF receipt='ok' THEN
   SELECT s.seat_no INTO seat FROM farm_v2_terrace.law_seats s
     WHERE s.team_id=p_team AND s.week_key=c.week_key AND s.occupant=p_actor;
   IF seat IS NULL THEN receipt:='unconfirmed'; END IF;
 ELSE seat:=NULL; END IF;
 INSERT INTO farm_v2_terrace.team_join_receipts(actor_id,request_id,team_id,week_key,status,seat_no,settled_at)
   VALUES(p_actor,p_request_id,p_team,c.week_key,receipt,seat,p_at);
 RETURN jsonb_build_object('status',receipt,'seat',seat,'notice','');
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.team_join_request_at(uuid,uuid,text,timestamptz) FROM PUBLIC;

-- Least privilege: the join runs as the server role that owns the terrace
-- schema (the API pool), exactly like law_join_at. No browser-facing role gets
-- EXECUTE, and the receipt table is never readable directly. RLS on the law
-- tables stays on, so no policy is added for a client role here.
DO $grant$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
   REVOKE ALL ON FUNCTION farm_v2_terrace.team_join_request_at(uuid,uuid,text,timestamptz) FROM anon;
   REVOKE ALL ON farm_v2_terrace.team_join_receipts FROM anon;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
   REVOKE ALL ON FUNCTION farm_v2_terrace.team_join_request_at(uuid,uuid,text,timestamptz) FROM authenticated;
   REVOKE ALL ON farm_v2_terrace.team_join_receipts FROM authenticated;
 END IF;
END $grant$;
COMMIT;
