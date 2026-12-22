-- Closed release candidate. Only the installed 970e5385 private sweep may be
-- invoked by the existing Farm service login. No player, plan, clock, target,
-- table grant or alternative rewards writer is exposed to the scheduler.
BEGIN;
DO $preflight$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.run_due_auto_hunts_v1()');
BEGIN
 IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f
     AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
     AND NOT p.prosecdef AND p.provolatile='v' AND p.prorettype='jsonb'::regtype
     AND p.proconfig @> ARRAY['search_path=pg_catalog','lock_timeout=250ms']
     AND md5(replace(p.prosrc,E'\r\n',E'\n'))='decab80a99f44027fe5378e7b89af559')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime'
     AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('farm_v2_runtime',current_user,'MEMBER')
 OR NOT has_schema_privilege('farm_v2_runtime','farm_v2_terrace','USAGE')
 OR has_function_privilege('farm_v2_runtime',f,'EXECUTE')
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_AUTHORITY_MISMATCH'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)<>1
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE enabled)
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_INSTALL_REQUIRES_CLOSED'; END IF;
END $preflight$;

CREATE FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $invoke$
BEGIN
 IF session_user<>'farm_v2_runtime' OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_AUTO_SCHEDULER_FORBIDDEN'; END IF;
 -- The exact existing private coordinator owns clock, qualification, plan,
 -- native transaction and receipt handling. Its own control lock is retained.
 RETURN farm_v2_terrace.run_due_auto_hunts_v1();
END $invoke$;
REVOKE ALL ON FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.invoke_scheduled_auto_hunts_v1() TO farm_v2_runtime;
COMMIT;
