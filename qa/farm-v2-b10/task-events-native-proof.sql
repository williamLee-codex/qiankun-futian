-- Runs only after the target fence, native migration and ACL assertions.
DO $b10_events$
DECLARE
  actor constant uuid := '2aaf2ec5-f12d-451b-8454-06b6dec260d6';
  receipt constant uuid := 'b55501c4-fb45-49c4-899f-d22628d4f82d';
  before_cutoff constant timestamptz := '2026-12-15 20:59:59Z';
  after_cutoff constant timestamptz := '2026-12-15 21:00:00Z';
BEGIN
 IF public.farm_v2_task_event_record(actor,receipt,'sow',2,before_cutoff) <> 'recorded'
 THEN RAISE EXCEPTION 'B10_TASK_SOW_MISMATCH'; END IF;
 IF public.farm_v2_task_event_record(actor,receipt,'sow',2,after_cutoff) <> 'duplicate'
 THEN RAISE EXCEPTION 'B10_TASK_REPLAY_MISMATCH'; END IF;
 IF public.farm_v2_task_event_record(actor,receipt,'harvest',2,after_cutoff) <> 'recorded'
 THEN RAISE EXCEPTION 'B10_TASK_HARVEST_MISMATCH'; END IF;
 IF public.farm_v2_task_event_counts(actor,before_cutoff,after_cutoff) IS DISTINCT FROM '{"sow":1}'::jsonb
    OR public.farm_v2_task_event_counts(actor,after_cutoff,after_cutoff+interval '1 day') IS DISTINCT FROM '{"harvest":1}'::jsonb
 THEN RAISE EXCEPTION 'B10_TASK_CUTOFF_COUNT_MISMATCH'; END IF;
END $b10_events$;
