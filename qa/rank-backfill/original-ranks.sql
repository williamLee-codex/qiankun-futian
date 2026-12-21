-- 隔離驗證用底座。rank_cycle_bounds 與 run_rank_settlement_tick 兩個函式
-- 直接取自 original-0051-recovery/rank-mail/0025-formal-guarded.sql（原文照貼），
-- 只有與時間邊界無關的周邊（快照檢查、期間登記、結算）以最小實作代替。
CREATE SCHEMA IF NOT EXISTS farm_v2_rank;
CREATE TABLE IF NOT EXISTS farm_v2_rank.control(scoring_enabled boolean NOT NULL);
INSERT INTO farm_v2_rank.control VALUES(true);
CREATE TABLE IF NOT EXISTS farm_v2_rank.rank_settlement_control(
  enabled boolean NOT NULL DEFAULT false,
  week_launch date,
  season_launch date);
INSERT INTO farm_v2_rank.rank_settlement_control(enabled,week_launch,season_launch) VALUES(true,'2026-01-01',NULL);
CREATE TABLE IF NOT EXISTS farm_v2_rank.periods(
  id serial PRIMARY KEY, kind text NOT NULL, cycle_key text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, finalized_at timestamptz,
  UNIQUE(kind,cycle_key));
CREATE TABLE IF NOT EXISTS farm_v2_rank.test_finalize_fail(cycle_key text);
CREATE TABLE IF NOT EXISTS farm_v2_rank.test_calls(tick_at timestamptz, at timestamptz DEFAULT now());
CREATE OR REPLACE FUNCTION public.farm_v2_rank_mail_maintenance() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"status":"stub"}'::jsonb; $$;
CREATE OR REPLACE FUNCTION farm_v2_rank.require_fresh_snapshots() RETURNS void LANGUAGE sql AS $$ SELECT NULL::void; $$;
CREATE OR REPLACE FUNCTION farm_v2_rank.define_period(p_kind text,p_key text,p_start timestamptz,p_end timestamptz)
RETURNS void LANGUAGE sql AS $$ INSERT INTO farm_v2_rank.periods(kind,cycle_key,starts_at,ends_at) VALUES(p_kind,p_key,p_start,p_end) ON CONFLICT DO NOTHING; $$;
CREATE OR REPLACE FUNCTION farm_v2_rank.finalize(p_id integer) RETURNS boolean LANGUAGE plpgsql AS $f$
DECLARE k text; done boolean;
BEGIN
 SELECT cycle_key INTO k FROM farm_v2_rank.periods WHERE id=p_id;
 IF EXISTS (SELECT 1 FROM farm_v2_rank.test_finalize_fail WHERE cycle_key=k) THEN
   RAISE EXCEPTION 'pending source for %', k USING ERRCODE='55000'; END IF;
 UPDATE farm_v2_rank.periods SET finalized_at=now() WHERE id=p_id AND finalized_at IS NULL RETURNING true INTO done;
 RETURN coalesce(done,false);
END $f$;

CREATE FUNCTION farm_v2_rank.rank_cycle_bounds(p_kind text,p_at timestamptz)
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
CREATE FUNCTION farm_v2_rank.run_rank_settlement_tick_original(p_at timestamptz)
RETURNS TABLE(cycle_kind text,cycle_key text,outcome text)
LANGUAGE plpgsql SET search_path=pg_catalog AS $tick$
DECLARE gate farm_v2_rank.rank_settlement_control; cfg record; row_window record; src record;
        current_window record; cursor_at timestamptz; attempts integer;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 IF p_at IS NULL OR NOT isfinite(p_at) OR p_at>clock_timestamp()
  THEN RAISE EXCEPTION 'Farm V2 settlement requires a valid current or past clock' USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17425) THEN RETURN; END IF;
 -- Serializes with existing record_score/finalize/gates using their own lifecycle lock.
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 SELECT * INTO STRICT gate FROM farm_v2_rank.rank_settlement_control;
 IF NOT gate.enabled OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN; END IF;
 FOR cfg IN SELECT * FROM (VALUES ('week'::text,gate.week_launch),('season'::text,gate.season_launch)) d(kind,start_date) LOOP
  SELECT * INTO STRICT current_window FROM farm_v2_rank.rank_cycle_bounds(cfg.kind,p_at);
  SELECT coalesce(max(p.ends_at),cfg.start_date) INTO cursor_at FROM farm_v2_rank.periods p WHERE p.kind=cfg.kind AND p.starts_at>=cfg.start_date;
  attempts:=0;
  WHILE cursor_at<=current_window.ends_at AND attempts<8 LOOP
   SELECT * INTO STRICT row_window FROM farm_v2_rank.rank_cycle_bounds(cfg.kind,cursor_at);
   IF row_window.starts_at<>cursor_at THEN
     RAISE EXCEPTION 'Farm V2 existing cycle is not canonical; no replacement attempted' USING ERRCODE='55000'; END IF;
   PERFORM farm_v2_rank.define_period(cfg.kind,row_window.cycle_key,row_window.starts_at,row_window.ends_at);
   cycle_kind:=cfg.kind; cycle_key:=row_window.cycle_key; outcome:='registered'; RETURN NEXT;
   cursor_at:=row_window.ends_at; attempts:=attempts+1;
  END LOOP;
 END LOOP;
 FOR src IN SELECT p.id,p.kind,p.cycle_key FROM farm_v2_rank.periods p
  WHERE p.finalized_at IS NULL AND p.ends_at<=p_at
    AND p.starts_at>=CASE p.kind WHEN 'week' THEN gate.week_launch ELSE gate.season_launch END
  ORDER BY p.ends_at,p.id LIMIT 16
 LOOP
  cycle_kind:=src.kind; cycle_key:=src.cycle_key;
  BEGIN
   outcome:=CASE WHEN farm_v2_rank.finalize(src.id) THEN 'finalized' ELSE 'already_finalized' END;
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
   outcome:='pending_source';
  END;
  RETURN NEXT;
 END LOOP;
END $tick$;
CREATE OR REPLACE FUNCTION farm_v2_rank.run_rank_settlement_tick(p_at timestamptz)
RETURNS TABLE(cycle_kind text,cycle_key text,outcome text)
LANGUAGE plpgsql SET search_path=pg_catalog AS $wrap$
BEGIN
 INSERT INTO farm_v2_rank.test_calls(tick_at) VALUES(p_at);
 RETURN QUERY SELECT * FROM farm_v2_rank.run_rank_settlement_tick_original(p_at);
END $wrap$;
