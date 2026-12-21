-- Integration patch for the rewards line (owner: xiaowei). NOT applied by the
-- farm build: it only shows how farm_v2_rewards.recurring_tasks can read the
-- event log that every successful farm operation already writes.
--
-- Why: manual sow, quick sow, 快速收播, 智慧收播 and harvest all end in the same
-- farm transaction, but the daily counter only saw some of them. The event log
-- holds one row per (request id, action, land), so retries and rollbacks add
-- nothing.
--
-- Actions written by the farm today:
--   'sow' | 'harvest'                                   -> 每日播種 / 每日收成
--   'visit' | 'borrow' | 'feed' | 'talisman'
--   | 'synthesize' | 'assist'                           -> 每週六項任務
--
-- Day and week open at 05:00 Asia/Taipei, exactly like the approved board
-- (「MM/DD 05:00－MM/DD 05:00」). Do not fall back to midnight.

CREATE OR REPLACE FUNCTION public.farm_v2_task_daily_progress(p_user uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(action, total), '{}'::jsonb) FROM (
    SELECT action, count(*)::integer AS total
      FROM public.farm_v2_task_events
     WHERE user_id = p_user
       AND action IN ('sow','harvest')
       AND occurred_at >= (date_trunc('day', (p_at - interval '5 hours') AT TIME ZONE 'Asia/Taipei') + interval '5 hours') AT TIME ZONE 'Asia/Taipei'
       AND occurred_at <  (date_trunc('day', (p_at - interval '5 hours') AT TIME ZONE 'Asia/Taipei') + interval '1 day 5 hours') AT TIME ZONE 'Asia/Taipei'
     GROUP BY action
  ) counted;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_task_weekly_progress(p_user uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(action, total), '{}'::jsonb) FROM (
    SELECT action, count(*)::integer AS total
      FROM public.farm_v2_task_events
     WHERE user_id = p_user
       AND action IN ('visit','borrow','feed','talisman','synthesize','assist')
       AND occurred_at >= (date_trunc('week', (p_at - interval '5 hours') AT TIME ZONE 'Asia/Taipei') + interval '5 hours') AT TIME ZONE 'Asia/Taipei'
       AND occurred_at <  (date_trunc('week', (p_at - interval '5 hours') AT TIME ZONE 'Asia/Taipei') + interval '7 days 5 hours') AT TIME ZONE 'Asia/Taipei'
     GROUP BY action
  ) counted;
$$;

-- The farmer automation runs outside the request path, so it must record its own
-- events. Use the request id of its farm transaction so a retry stays a
-- duplicate:
--   select farm_v2_task_event_record(p_user, p_request_id, 'sow',     p_land_id, now());
--   select farm_v2_task_event_record(p_user, p_request_id, 'harvest', p_land_id, now());
-- If it already knows a batch of finished operations, replay them at once:
--   select farm_v2_task_events_backfill($1::jsonb);
