-- Extend only the existing authorized Farm cron; no new schedule and no
-- capability to enqueue a message with a caller-chosen recipient or payload.
BEGIN;
CREATE FUNCTION public.farm_v2_break_rank_mail_maintenance_v1()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $tick$
DECLARE w date; snapshot jsonb; plans jsonb; p record; n int:=0; attempted int:=0;
BEGIN
 IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'TERRACE_BREAK_WORKER_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND enabled)
   OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
   OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 SELECT week-7 INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 snapshot:=farm_v2_terrace.freeze_break_week_v1(w);
 IF snapshot->>'status' IS DISTINCT FROM 'frozen' THEN RETURN jsonb_build_object('status',snapshot->>'status'); END IF;
 plans:=farm_v2_terrace_sealed_private.prepare_break_chest_v1(w);
 IF plans->>'status' IS DISTINCT FROM 'prepared_for_mail' THEN RETURN jsonb_build_object('status',plans->>'status'); END IF;
 FOR p IN SELECT r.payout_id FROM farm_v2_terrace_sealed_private.rank_receipt r
  WHERE r.week_key=w AND r.board='breaks' AND r.settlement_sha=plans->>'sha256'
  ORDER BY r.owner_id LOOP
  attempted:=attempted+1;
  IF farm_v2_terrace_sealed_private.queue_break_mail_v1(p.payout_id) IS NOT NULL THEN n:=n+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN n=attempted THEN 'ready' ELSE 'incomplete' END,'week',w,
    'attempted',attempted,'accepted',n);
END $tick$;
REVOKE ALL ON FUNCTION public.farm_v2_break_rank_mail_maintenance_v1() FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_break_rank_mail_maintenance_v1() TO farm_v2_runtime;
COMMIT;
