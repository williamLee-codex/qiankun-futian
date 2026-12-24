-- CLOSED CANDIDATE: inspection/test only; separate production approval and source qualification required.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.farm_v2_rank_mail_maintenance()'::regprocedure)) IS DISTINCT FROM '15de908cc5dabf23a40b2fc6c18c815d'
 OR md5(pg_get_functiondef('farm_v2_rank.engagement_friend_mutation()'::regprocedure)) IS DISTINCT FROM 'd30efd3dd415b97ee686dc07d2335407'
 THEN RAISE EXCEPTION 'RANK_DRAIN_BASELINE_CHANGED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled OR practice_enabled OR intake_enabled OR go_live_at IS NOT NULL)
 OR EXISTS(SELECT FROM farm_v2_rank.collection_control WHERE intake_enabled OR go_live_at IS NOT NULL)
 OR EXISTS(SELECT FROM farm_v2_rank.cultivation_control WHERE capture_display OR intake_enabled OR go_live_at IS NOT NULL)
 THEN RAISE EXCEPTION 'RANK_DRAIN_NOT_CLOSED'; END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='farm_v2_friend_release_receipt_fence' AND tgrelid='public.farm_v2_mutation'::regclass AND tgenabled IN ('O','A') AND tgdeferrable AND tginitdeferred)
 THEN RAISE EXCEPTION 'RANK_DRAIN_FENCE_MISSING'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_rank.engagement_friend_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a uuid; t uuid; k text; at_time timestamptz; selector text;
BEGIN
 IF NEW.transaction_state<>'COMPLETED' OR NEW.response->'successful' IS DISTINCT FROM 'true'::jsonb
  OR NEW.action !~ '^FRIEND:(BORROW|ASSIST):[a-f0-9-]{36}:([2-5]|AUTO)$' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 IF NOT (SELECT social_enabled FROM farm_v2_rank.engagement_control) THEN RETURN NEW; END IF;
 BEGIN a:=NEW.user_id::uuid; t:=split_part(NEW.action,':',3)::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN NEW; END;
 k:=lower(split_part(NEW.action,':',2)); at_time:=clock_timestamp();
 selector:=split_part(NEW.action,':',4);
 IF selector='AUTO' THEN
   -- Production one-click children use the exact held receipt. No preview flags,
   -- client fields, test friendScore, or extra land-based points are accepted.
   IF NEW.request_id !~ ('^farm-'||k||'-all:')
      OR NEW.response->'oneClick' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(NEW.response->'landIds') IS DISTINCT FROM 'array'
   THEN RETURN NEW; END IF;
   IF jsonb_array_length(NEW.response->'landIds')=0 THEN RETURN NEW; END IF;
   IF NOT EXISTS (
       SELECT FROM farm_v2_friend_batch_release.verified_holds h
       WHERE h.actor=a AND h.target=t AND h.child_request=NEW.request_id
         AND h.kind=upper(k)
         AND h.day_start=((floor(extract(epoch FROM at_time)*1000)::bigint+10800000)/86400000)*86400000-10800000
         AND floor(extract(epoch FROM at_time)*1000)::bigint>=h.verified_at_ms
         AND floor(extract(epoch FROM at_time)*1000)::bigint<h.expires_at_ms
   ) THEN RETURN NEW; END IF;
   -- Existing DEFERRABLE constraint trigger validates both operation permits.
   -- A failed/rolled-back native receipt rolls back these queued events as well.
 END IF;
 PERFORM farm_v2_rank.queue_engagement(a,k,NULL,at_time,t);
 PERFORM farm_v2_rank.queue_engagement(t,'active',NULL,at_time,a);
 RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.farm_v2_rank_mail_maintenance()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE plan record; status record; n_created int:=0;n_finished int:=0;n_waiting int:=0;n_sent int:=0;n_failed int:=0;n_rank_imported int:=0;n_rank_deferred int:=0; shared_mail boolean; shared_awards boolean; peak_mail boolean;
BEGIN
 SELECT send_enabled AND claim_enabled, peak_send_enabled AND peak_claim_enabled
 INTO STRICT shared_mail, peak_mail FROM farm_v2_rank.reward_mail_control;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
    AND NOT shared_mail AND NOT peak_mail
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17525) THEN RETURN jsonb_build_object('status','busy'); END IF;
 -- Import only bounded, server-committed earnings receipts before a period can be finalized.
 IF (shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled))
    AND EXISTS(SELECT FROM farm_v2_rank.earnings_import_control WHERE enabled)
    AND EXISTS(SELECT FROM farm_v2_rank.control WHERE scoring_enabled) THEN
  IF NOT pg_try_advisory_xact_lock(1712211002,17408) THEN RETURN jsonb_build_object('status','busy'); END IF;
  SELECT count(*) FILTER (WHERE e.result='imported'),
         count(*) FILTER (WHERE e.result IN ('unclassified','missing_schedule'))
    INTO n_rank_imported,n_rank_deferred FROM farm_v2_rank.drain_earnings(100) e;
 END IF;
 -- Drain authenticated, immutable donation and native planting evidence before finalization.
 IF (shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled))
    AND EXISTS(SELECT FROM farm_v2_rank.merit_control WHERE rank_enabled)
    AND EXISTS(SELECT FROM farm_v2_rank.control WHERE scoring_enabled) THEN
   IF NOT pg_try_advisory_xact_lock(1712211002,17408) THEN RETURN jsonb_build_object('status','busy'); END IF;
   PERFORM * FROM farm_v2_rank.drain_legacy_merit_donations(100);
   PERFORM * FROM farm_v2_rank.drain_merit(100);
 END IF;
 -- Existing authoritative drains must run before the same period can finalize.
 IF (shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled))
    AND EXISTS(SELECT FROM farm_v2_rank.control WHERE scoring_enabled) THEN
   IF NOT pg_try_advisory_xact_lock(1712211002,17408) THEN RETURN jsonb_build_object('status','busy'); END IF;
   IF EXISTS(SELECT FROM farm_v2_rank.engagement_control c WHERE c.intake_enabled AND c.go_live_at IS NOT NULL AND (c.social_enabled OR c.practice_enabled))
      AND NOT EXISTS(SELECT FROM farm_v2_rank.engagement_events e CROSS JOIN farm_v2_rank.engagement_control c WHERE e.disposition='pending' AND ((e.board='social' AND NOT c.social_enabled) OR (e.board='practice' AND NOT c.practice_enabled))) THEN
      PERFORM * FROM farm_v2_rank.drain_engagement(500);
   END IF;
   IF EXISTS(SELECT FROM farm_v2_rank.collection_control WHERE intake_enabled AND go_live_at IS NOT NULL) THEN
      PERFORM * FROM farm_v2_rank.drain_collection(100);
   END IF;
   IF EXISTS(SELECT FROM farm_v2_rank.cultivation_control WHERE intake_enabled AND go_live_at IS NOT NULL) THEN
      PERFORM * FROM farm_v2_rank.drain_synthesis(100);
      PERFORM * FROM farm_v2_rank.drain_aura(100);
   END IF;
 END IF;
 IF shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled) THEN
 FOR status IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(clock_timestamp()) LOOP
   n_created:=n_created+CASE status.outcome WHEN 'registered' THEN 1 ELSE 0 END;
   n_finished:=n_finished+CASE status.outcome WHEN 'finalized' THEN 1 ELSE 0 END;
   n_waiting:=n_waiting+CASE status.outcome WHEN 'pending_source' THEN 1 ELSE 0 END;
 END LOOP;
 END IF;
 shared_awards:=shared_mail AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled);
 IF peak_mail OR shared_awards THEN
  FOR plan IN
   WITH eligible AS (
    SELECT 'farm_v2.rank:'||p.kind||':'||p.cycle_key||':'||s.board||':'||s.place AS k,p.finalized_at AS t
    FROM farm_v2_rank.results s JOIN farm_v2_rank.periods p ON p.id=s.period_id
    WHERE shared_awards AND p.finalized_at IS NOT NULL AND s.member_id IS NOT NULL
    UNION ALL
    SELECT 'farm_v2.peak:'||a.achievement_key||':'||a.member_id AS k,a.earned_at AS t FROM farm_v2_rank.achievements a WHERE peak_mail
    UNION ALL
    SELECT m.delivery_key,m.earned_at FROM farm_v2_rank.merit_pending_realms m WHERE shared_awards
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
 RETURN jsonb_build_object('status','ready','registered',n_created,'finalized',n_finished,'pending',n_waiting,'queued',n_sent,'failed',n_failed,'earningsImported',n_rank_imported,'earningsDeferred',n_rank_deferred);
END $function$
;
COMMIT;
