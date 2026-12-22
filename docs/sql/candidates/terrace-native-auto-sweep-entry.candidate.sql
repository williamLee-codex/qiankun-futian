-- Private, closed candidate entry for the existing cron transport. No new
-- cron registration, activation, checkout, quota, reward rules or grants.
-- Deploy only after the server-owned interaction batch is present and attested.
-- A successful batch uses the actor's remaining independent daily interactions;
-- the same transaction rolls back both native phases when either is unconfirmed.
BEGIN;
CREATE FUNCTION farm_v2_terrace.run_due_auto_hunts_v1() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog SET lock_timeout='250ms' AS $sweep$
DECLARE
 run_at timestamptz := clock_timestamp();
 c record;
 candidate record;
 taps jsonb;
 interactions jsonb;
 qualification jsonb;
 ran integer := 0;
 skipped integer := 0;
BEGIN
 IF NOT EXISTS (SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled)
 THEN RETURN jsonb_build_object('status','disabled','ran',0,'skipped',0); END IF;

 SELECT * INTO STRICT c FROM farm_v2_terrace.auto_hunt_daily_clock_v1(run_at);
 IF c.reached IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','not_due','ran',0,'skipped',0); END IF;

 -- The native interaction executor must resolve its server-owned plan, use
 -- the same daily quotas/reward authority as an explicit interaction and
 -- return {status:'ok',initial_remaining:N,applied:N}. A TAP receipt alone
 -- never proves the independent interaction execution.
 IF to_regprocedure('farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_AUTHORITY_UNAVAILABLE'; END IF;

 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-terrace-auto-sweep-v1',0))
 THEN RETURN jsonb_build_object('status','incomplete','ran',0,'skipped',0); END IF;

 FOR candidate IN
   SELECT * FROM farm_v2_terrace.read_due_native_auto_pending_taps_v1(run_at,NULL,NULL,33)
   ORDER BY team_id,actor_id
 LOOP
   -- Report a backlog as incomplete rather than acknowledging the daily sweep
   -- after only the first page. An authorized retry resumes from native receipts.
   IF ran+skipped>=32 THEN skipped:=skipped+1; EXIT; END IF;
   BEGIN
     -- Obtain the current team/seat, entitlement, opt-in and paid-authority
     -- locks before any interaction write. Both native phases keep these locks.
     qualification:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day,candidate.seated_at);
     IF qualification->>'status' IS DISTINCT FROM 'ok' THEN
       RAISE EXCEPTION 'TERRACE_AUTO_QUALIFICATION_UNCONFIRMED';
     END IF;

     interactions:=farm_v2_terrace.commit_paid_auto_interaction_batch_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day);
     IF interactions->>'status' IS DISTINCT FROM 'ok'
        OR jsonb_typeof(interactions->'initial_remaining') IS DISTINCT FROM 'number'
        OR coalesce(interactions->>'initial_remaining','') !~ '^[0-3]$'
        OR (interactions->'initial_remaining') IS DISTINCT FROM (interactions->'applied')
     THEN RAISE EXCEPTION 'TERRACE_AUTO_INTERACTION_UNCONFIRMED'; END IF;

     -- Do not acknowledge a replayed/orphaned tap receipt. A non-settled tap
     -- aborts the subtransaction, including any interaction writes above.
     taps:=farm_v2_terrace.commit_paid_auto_tap_batch_v1(
       candidate.actor_id,candidate.team_id,candidate.week,candidate.day);
     IF taps->>'status' IS DISTINCT FROM 'taps_settled'
        OR jsonb_typeof(taps->'receipts') IS DISTINCT FROM 'array' THEN
       RAISE EXCEPTION 'TERRACE_AUTO_TAPS_UNCONFIRMED';
     END IF;
     IF jsonb_array_length(taps->'receipts')>3 THEN
       RAISE EXCEPTION 'TERRACE_AUTO_TAPS_UNCONFIRMED';
     END IF;

     ran:=ran+1;
   EXCEPTION WHEN OTHERS THEN
     -- Per-candidate subtransaction rolls back any writes made by either
     -- phase without masking the incomplete day or leaking player data.
     skipped:=skipped+1;
   END;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN skipped=0 THEN 'ok' ELSE 'incomplete' END,
   'ran',ran,'skipped',skipped);
END $sweep$;
REVOKE ALL ON FUNCTION farm_v2_terrace.run_due_auto_hunts_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
