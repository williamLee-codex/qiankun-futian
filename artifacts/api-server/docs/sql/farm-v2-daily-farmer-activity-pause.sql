-- Safe release rollback: preserve completed receipts and existing daily progress.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.farm_v2_mutation DISABLE TRIGGER farm_v2_daily_farmer_completed;
COMMIT;
