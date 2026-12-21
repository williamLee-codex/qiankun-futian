-- T11/T12 terminal distinction. Disposable PG only. The root owns the membership trigger.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.tian_event_effects') IS NULL
 OR to_regprocedure('farm_v2_terrace.tian_event_consume_at(uuid,uuid,date,uuid,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TIAN_EVENT_EXPIRY_ISOLATED_ONLY'; END IF;
 IF NOT EXISTS (
 SELECT 1 FROM pg_constraint
 WHERE conrelid='farm_v2_terrace.tian_event_effects'::regclass AND contype='c'
 AND conname='tian_event_effects_check'
 AND pg_get_constraintdef(oid)='CHECK (((remaining = 0) = (consumed_request IS NOT NULL)))')
 THEN RAISE EXCEPTION 'TERRACE_TIAN_EVENT_EXPIRY_UNKNOWN_BASE'; END IF;
END $guard$;
ALTER TABLE farm_v2_terrace.tian_event_effects
 ADD COLUMN expired_at timestamptz,
 DROP CONSTRAINT tian_event_effects_check,
 ADD CONSTRAINT tian_event_effects_terminal_check CHECK (
   (remaining=1 AND consumed_request IS NULL AND expired_at IS NULL)
   OR (remaining=0 AND (
     (consumed_request IS NOT NULL AND expired_at IS NULL)
     OR (consumed_request IS NULL AND expired_at IS NOT NULL AND isfinite(expired_at) AND expired_at>=activated_at)
   ))
 );
COMMIT;
