-- One row per successful farm operation, used by the daily and weekly task
-- counters. This is an event log only: no wallet and no warehouse ledger.
BEGIN;

CREATE TABLE IF NOT EXISTS public.farm_v2_task_events (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('sow','harvest','visit','borrow','feed','talisman','synthesize','assist')),
  land_id integer NOT NULL DEFAULT 0 CHECK (land_id >= 0),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id, action, land_id)
);
CREATE INDEX IF NOT EXISTS farm_v2_task_events_user_time
  ON public.farm_v2_task_events (user_id, occurred_at DESC);
ALTER TABLE public.farm_v2_task_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_task_events FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_task_event_record(
  p_user uuid, p_request uuid, p_action text, p_land integer, p_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_action IS NULL
     OR p_action NOT IN ('sow','harvest','visit','borrow','feed','talisman','synthesize','assist')
  THEN RAISE EXCEPTION 'TASK_EVENT_INPUT'; END IF;
  INSERT INTO public.farm_v2_task_events (user_id,request_id,action,land_id,occurred_at)
  VALUES (p_user,p_request,p_action,coalesce(p_land,0),coalesce(p_at, now()))
  ON CONFLICT (user_id,request_id,action,land_id) DO NOTHING;
  IF FOUND THEN RETURN 'recorded'; END IF;
  RETURN 'duplicate';
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_task_event_counts(p_user uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(action, total), '{}'::jsonb) FROM (
    SELECT action, count(*)::integer AS total
      FROM public.farm_v2_task_events
     WHERE user_id = p_user AND occurred_at >= p_from AND occurred_at < p_to
     GROUP BY action
  ) counted;
$$;

-- Reliable backfill: a caller replays events it knows succeeded (for example the
-- farmer worker's own transaction log). Replaying the same rows is a no-op.
CREATE OR REPLACE FUNCTION public.farm_v2_task_events_backfill(p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_event jsonb;
  v_recorded integer := 0;
  v_duplicate integer := 0;
  v_result text;
BEGIN
  IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN RAISE EXCEPTION 'TASK_BACKFILL_INPUT'; END IF;
  FOR v_event IN SELECT * FROM jsonb_array_elements(p_events) LOOP
    v_result := public.farm_v2_task_event_record(
      (v_event->>'userId')::uuid, (v_event->>'requestId')::uuid, v_event->>'action',
      nullif(v_event->>'landId','')::integer,
      coalesce((v_event->>'occurredAt')::timestamptz, now()));
    IF v_result = 'recorded' THEN v_recorded := v_recorded + 1; ELSE v_duplicate := v_duplicate + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('recorded', v_recorded, 'duplicate', v_duplicate);
END; $$;

REVOKE ALL ON FUNCTION
  public.farm_v2_task_event_record(uuid,uuid,text,integer,timestamptz),
  public.farm_v2_task_event_counts(uuid,timestamptz,timestamptz),
  public.farm_v2_task_events_backfill(jsonb) FROM PUBLIC;

DO $$
DECLARE v_role name;
BEGIN
  FOR v_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    EXECUTE format('REVOKE ALL ON public.farm_v2_task_events FROM %I', v_role);
    EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_task_event_record(uuid,uuid,text,integer,timestamptz), public.farm_v2_task_event_counts(uuid,timestamptz,timestamptz), public.farm_v2_task_events_backfill(jsonb) FROM %I',v_role);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    CREATE POLICY farm_v2_task_events_runtime_read ON public.farm_v2_task_events
      FOR SELECT TO farm_v2_runtime USING (true);
    CREATE POLICY farm_v2_task_events_runtime_append ON public.farm_v2_task_events
      FOR INSERT TO farm_v2_runtime WITH CHECK (true);
    GRANT SELECT, INSERT ON public.farm_v2_task_events TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_task_event_record(uuid,uuid,text,integer,timestamptz) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_task_event_counts(uuid,timestamptz,timestamptz) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_task_events_backfill(jsonb) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
