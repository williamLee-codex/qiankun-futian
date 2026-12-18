CREATE OR REPLACE FUNCTION public.farm_v2_rank_mail_maintenance()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE plan record; status record; n_created int:=0;n_finished int:=0;n_waiting int:=0;n_sent int:=0;n_failed int:=0;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
    AND NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17525) THEN RETURN jsonb_build_object('status','busy'); END IF;
 FOR status IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(clock_timestamp()) LOOP
   n_created:=n_created+CASE status.outcome WHEN 'registered' THEN 1 ELSE 0 END;
   n_finished:=n_finished+CASE status.outcome WHEN 'finalized' THEN 1 ELSE 0 END;
   n_waiting:=n_waiting+CASE status.outcome WHEN 'pending_source' THEN 1 ELSE 0 END;
 END LOOP;
 IF EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled) THEN
  FOR plan IN
   WITH eligible AS (
    SELECT 'farm_v2.rank:'||p.kind||':'||p.cycle_key||':'||s.board||':'||s.place AS k,p.finalized_at AS t
    FROM farm_v2_rank.results s JOIN farm_v2_rank.periods p ON p.id=s.period_id
    WHERE p.finalized_at IS NOT NULL AND s.member_id IS NOT NULL
    UNION ALL
    SELECT 'farm_v2.peak:'||a.achievement_key||':'||a.member_id AS k,a.earned_at AS t FROM farm_v2_rank.achievements a
    UNION ALL
    SELECT m.delivery_key,m.earned_at FROM farm_v2_rank.merit_pending_realms m
   )
   SELECT q.k FROM eligible q
   WHERE NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents p WHERE p.delivery_key=q.k)
   ORDER BY q.t,q.k LIMIT 50
  LOOP
   BEGIN
    IF farm_v2_rank.queue_frozen_reward_mail(plan.k) IS NOT NULL THEN n_sent:=n_sent+1; ELSE n_failed:=n_failed+1; END IF;
   EXCEPTION WHEN OTHERS THEN
    -- The intent and real notification are in one savepoint. Retry can safely
    -- repair a bad recipient without writing a second mailbox entry.
    n_failed:=n_failed+1;
   END;
  END LOOP;
 END IF;
 RETURN jsonb_build_object('status','ready','registered',n_created,'finalized',n_finished,'pending',n_waiting,'queued',n_sent,'failed',n_failed);
END $function$;
