-- Resume only after reviewing the deployed API and the approved daily schedule.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.farm_v2_mutation ENABLE TRIGGER farm_v2_daily_farmer_completed;
COMMIT;
