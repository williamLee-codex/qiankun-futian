CREATE SCHEMA IF NOT EXISTS farm_v2_rank;
CREATE TABLE IF NOT EXISTS farm_v2_rank.rank_settlement_control(enabled boolean NOT NULL, week_launch date, season_launch date);
INSERT INTO farm_v2_rank.rank_settlement_control VALUES(true,'2026-01-01','2026-01-01');
CREATE TABLE IF NOT EXISTS farm_v2_rank.test_outcomes(cycle_kind text, cycle_key text, outcome text);
CREATE TABLE IF NOT EXISTS farm_v2_rank.test_calls(tick_at timestamptz);
CREATE OR REPLACE FUNCTION public.farm_v2_rank_mail_maintenance() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"status":"stub"}'::jsonb; $$;

-- 官方行事曆的等價實作：台灣時間週一 05:00 換週。
CREATE OR REPLACE FUNCTION farm_v2_rank.rank_cycle_bounds(p_kind text,p_at timestamptz)
RETURNS TABLE(cycle_key text,starts_at timestamptz,ends_at timestamptz)
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $cal$
 WITH b AS (
  SELECT date_trunc(CASE p_kind WHEN 'week' THEN 'week' ELSE 'quarter' END,
              (p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours') AS d
  WHERE p_kind IN ('week','season') AND isfinite(p_at)
 )
 SELECT CASE p_kind WHEN 'week' THEN to_char(d,'IYYY-"W"IW') ELSE to_char(d,'YYYY-"Q"Q') END,
   (d+interval '5 hours') AT TIME ZONE 'Asia/Taipei',
   (d+interval '5 hours'+CASE p_kind WHEN 'week' THEN interval '7 days' ELSE interval '3 months' END) AT TIME ZONE 'Asia/Taipei'
 FROM b
$cal$;

CREATE OR REPLACE FUNCTION farm_v2_rank.run_rank_settlement_tick(p_at timestamptz)
RETURNS TABLE(cycle_kind text,cycle_key text,outcome text)
LANGUAGE plpgsql AS $tick$
BEGIN
 IF EXISTS (SELECT 1 FROM farm_v2_rank.test_outcomes o WHERE o.cycle_key='__raise__') THEN
   RAISE EXCEPTION 'RANK_TICK_TEST_FAILURE'; END IF;
 INSERT INTO farm_v2_rank.test_calls VALUES(p_at);
 RETURN QUERY SELECT o.cycle_kind,o.cycle_key,o.outcome FROM farm_v2_rank.test_outcomes o;
END $tick$;
CREATE TABLE IF NOT EXISTS farm_v2_rank.backfill_log(
  week_key text PRIMARY KEY,
  week_end timestamptz NOT NULL,
  settled_at timestamptz NOT NULL,
  outcome jsonb NOT NULL,
  actor text NOT NULL DEFAULT current_user,
  ran_at timestamptz NOT NULL DEFAULT now());
