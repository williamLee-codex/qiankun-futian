-- W51 週榜補結算（防重複）。預設 dry run，結尾固定 ROLLBACK。
--
-- 正式執行（單一交易）：
--   SET LOCAL farm_v2.rank_backfill_apply='yes';
--   SET LOCAL farm_v2.rank_backfill_week='2026-W51';
-- 本檔只呼叫官方 farm_v2_rank.run_rank_settlement_tick(該週結束時間)，
-- 不重新實作任何派獎或名次規則。
BEGIN;
DO $backfill$
DECLARE
  apply_mode boolean := coalesce(current_setting('farm_v2.rank_backfill_apply',true),'no')='yes';
  target text := coalesce(nullif(current_setting('farm_v2.rank_backfill_week',true),''),
                          to_char(clock_timestamp(),'IYYY-"W"IW'));
  week_end timestamptz;
  step record; n int := 0; out jsonb := '{}'::jsonb;
BEGIN
  IF to_regprocedure('public.farm_v2_rank_mail_maintenance()') IS NULL THEN
    RAISE EXCEPTION 'RANK_ROUTINE_MISSING'; END IF;
  IF to_regprocedure('farm_v2_rank.run_rank_settlement_tick(timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'RANK_TICK_MISSING'; END IF;
  IF to_regclass('farm_v2_rank.rank_settlement_control') IS NULL THEN
    RAISE EXCEPTION 'RANK_CONTROL_MISSING'; END IF;
  IF NOT coalesce((SELECT enabled FROM farm_v2_rank.rank_settlement_control LIMIT 1),false) THEN
    RAISE EXCEPTION 'RANK_SETTLEMENT_DISABLED'; END IF;

  week_end := to_date(target,'IYYY-"W"IW')::timestamptz + interval '7 days' - interval '1 second';

  CREATE TABLE IF NOT EXISTS farm_v2_rank.backfill_log(
    week_key text PRIMARY KEY,
    week_end timestamptz NOT NULL,
    outcome jsonb NOT NULL,
    actor text NOT NULL DEFAULT current_user,
    ran_at timestamptz NOT NULL DEFAULT now());

  IF EXISTS (SELECT 1 FROM farm_v2_rank.backfill_log WHERE week_key=target) THEN
    RAISE NOTICE 'RANK_BACKFILL_SKIP week=% already settled', target;
    RETURN;
  END IF;

  RAISE NOTICE 'RANK_BACKFILL % week=% week_end=%', CASE WHEN apply_mode THEN 'APPLY' ELSE 'DRY_RUN' END, target, week_end;
  IF NOT apply_mode THEN RETURN; END IF;

  FOR step IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(week_end) LOOP
    n := n + 1;
    out := jsonb_set(out, ARRAY[coalesce(step.outcome,'unknown')],
      to_jsonb(coalesce((out->>coalesce(step.outcome,'unknown'))::int,0)+1), true);
  END LOOP;

  INSERT INTO farm_v2_rank.backfill_log(week_key,week_end,outcome)
  VALUES(target,week_end,out||jsonb_build_object('steps',n))
  ON CONFLICT(week_key) DO NOTHING;

  RAISE NOTICE 'RANK_BACKFILL_DONE week=% steps=% outcome=%', target, n, out;
END $backfill$;
ROLLBACK;
