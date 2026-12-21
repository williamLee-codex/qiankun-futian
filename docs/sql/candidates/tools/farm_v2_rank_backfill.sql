-- W51 週榜補結算（防重複、可重試）。
--
-- 週界線一律取自既有 farm_v2_rank.rank_cycle_bounds('week', ...)：
-- 台灣時間週一 05:00 換週，不自行計算星期日 23:59。
--
-- 預覽（預設，不改任何資料）：
--   psql -v ON_ERROR_STOP=1 -v week=2026-W51 -f farm_v2_rank_backfill.sql
-- 正式提交（兩個開關都要開）：
--   psql -v ON_ERROR_STOP=1 -v week=2026-W51 -v commit=1 -f farm_v2_rank_backfill.sql
--   並在同一連線先 SET farm_v2.rank_backfill_apply='yes'；
--   或在呼叫前加 -c "SET farm_v2.rank_backfill_apply='yes'"（同一 session）。
\if :{?commit}
\else
\set commit 0
\endif
\if :{?week}
\else
\set week ''
\endif
BEGIN;
SET LOCAL farm_v2.rank_backfill_week = :'week';
SET LOCAL farm_v2.rank_backfill_commit = :'commit';
DO $backfill$
DECLARE
  want_commit boolean := coalesce(nullif(current_setting('farm_v2.rank_backfill_commit',true),''),'0')='1';
  apply_mode  boolean := coalesce(current_setting('farm_v2.rank_backfill_apply',true),'no')='yes';
  target text := nullif(current_setting('farm_v2.rank_backfill_week',true),'');
  bounds record; settle_at timestamptz; step record;
  steps int := 0; finalized int := 0; pending int := 0; seen_target boolean := false; foreign_finalized int := 0;
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'RANK_BACKFILL_WEEK_REQUIRED'; END IF;
  IF to_regprocedure('public.farm_v2_rank_mail_maintenance()') IS NULL THEN
    RAISE EXCEPTION 'RANK_ROUTINE_MISSING'; END IF;
  IF to_regprocedure('farm_v2_rank.run_rank_settlement_tick(timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'RANK_TICK_MISSING'; END IF;
  IF to_regprocedure('farm_v2_rank.rank_cycle_bounds(text,timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'RANK_CYCLE_BOUNDS_MISSING'; END IF;
  IF to_regclass('farm_v2_rank.rank_settlement_control') IS NULL THEN
    RAISE EXCEPTION 'RANK_CONTROL_MISSING'; END IF;
  IF NOT coalesce((SELECT enabled FROM farm_v2_rank.rank_settlement_control LIMIT 1),false) THEN
    RAISE EXCEPTION 'RANK_SETTLEMENT_DISABLED'; END IF;
  IF want_commit AND NOT apply_mode THEN
    RAISE EXCEPTION 'RANK_BACKFILL_APPLY_NOT_ACKNOWLEDGED'; END IF;

  -- 週界線來自官方行事曆：先用該週週一中午取 bounds，再確認 cycle_key 相符。
  SELECT * INTO bounds FROM farm_v2_rank.rank_cycle_bounds('week',
    (to_date(target,'IYYY-"W"IW') + interval '12 hours') AT TIME ZONE 'Asia/Taipei');
  IF bounds.cycle_key IS DISTINCT FROM target THEN
    RAISE EXCEPTION 'RANK_WEEK_KEY_MISMATCH: % != %', bounds.cycle_key, target; END IF;
  settle_at := bounds.ends_at;

  CREATE TABLE IF NOT EXISTS farm_v2_rank.backfill_log(
    week_key text PRIMARY KEY,
    week_end timestamptz NOT NULL,
    settled_at timestamptz NOT NULL,
    outcome jsonb NOT NULL,
    actor text NOT NULL DEFAULT current_user,
    ran_at timestamptz NOT NULL DEFAULT now());

  IF EXISTS (SELECT 1 FROM farm_v2_rank.backfill_log WHERE week_key=target) THEN
    RAISE NOTICE 'RANK_BACKFILL_SKIP week=% already finalized', target;
    RETURN;
  END IF;

  RAISE NOTICE 'RANK_BACKFILL % week=% starts_at=% ends_at=% tick_at=%',
    CASE WHEN want_commit THEN 'COMMIT' ELSE 'PREVIEW' END, target, bounds.starts_at, bounds.ends_at, settle_at;
  IF NOT want_commit THEN RETURN; END IF;

  FOR step IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(settle_at) LOOP
    steps := steps + 1;
    IF step.cycle_kind='week' AND step.cycle_key=target THEN
      seen_target := true;
      IF step.outcome IN ('finalized','already_finalized') THEN finalized := finalized + 1;
      ELSIF step.outcome='pending_source' THEN pending := pending + 1;
      END IF;
    ELSIF step.outcome IN ('finalized','already_finalized') THEN
      -- 其他週次或任何賽季被結算 = 越界，整筆中止。
      foreign_finalized := foreign_finalized + 1;
      RAISE WARNING 'RANK_BACKFILL_FOREIGN_FINALIZED kind=% cycle=%', step.cycle_kind, step.cycle_key;
    END IF;
  END LOOP;
  IF foreign_finalized>0 THEN RAISE EXCEPTION 'RANK_BACKFILL_CROSS_CYCLE_FINALIZED'; END IF;

  -- 只有「本週真的 finalized 且沒有 pending_source」才留完成紀錄，其餘一律可重試。
  -- 已被官方流程結算過的週次，tick 不會再回報；以 periods 的 finalized_at 為權威確認。
  IF NOT seen_target AND EXISTS (SELECT 1 FROM farm_v2_rank.periods
      WHERE kind='week' AND cycle_key=target AND finalized_at IS NOT NULL) THEN
    seen_target := true; finalized := greatest(finalized,1); steps := greatest(steps,1);
  END IF;
  IF steps=0 THEN RAISE NOTICE 'RANK_BACKFILL_INCOMPLETE week=% reason=no_steps', target; RETURN; END IF;
  IF NOT seen_target THEN RAISE NOTICE 'RANK_BACKFILL_INCOMPLETE week=% reason=target_not_reached steps=%', target, steps; RETURN; END IF;
  IF pending>0 THEN RAISE NOTICE 'RANK_BACKFILL_INCOMPLETE week=% reason=pending_source', target; RETURN; END IF;
  IF finalized=0 THEN RAISE NOTICE 'RANK_BACKFILL_INCOMPLETE week=% reason=not_finalized', target; RETURN; END IF;

  INSERT INTO farm_v2_rank.backfill_log(week_key,week_end,settled_at,outcome)
  VALUES(target,bounds.ends_at,settle_at,jsonb_build_object('steps',steps,'finalized',finalized))
  ON CONFLICT(week_key) DO NOTHING;
  RAISE NOTICE 'RANK_BACKFILL_DONE week=% steps=% finalized=%', target, steps, finalized;
END $backfill$;
\if :commit
COMMIT;
\else
ROLLBACK;
\endif
