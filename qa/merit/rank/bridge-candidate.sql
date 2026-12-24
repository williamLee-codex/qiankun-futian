-- Apply only after the canonical receipt helper, while production remains gated off.
CREATE OR REPLACE FUNCTION farm_v2_rank.project_legacy_merit_donation(p_member uuid,p_request uuid)
RETURNS text LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $f$
DECLARE e record; k text; s text;
BEGIN
 IF NOT (SELECT rank_enabled FROM farm_v2_rank.merit_control) OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN 'paused'; END IF;
 k := 'legacy-merit-donation:'||p_member::text||':'||p_request::text;
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 PERFORM pg_advisory_xact_lock(hashtextextended(k,1));
 SELECT * INTO STRICT e FROM farm_v2_rank.canonical_merit_receipts(p_member) q WHERE q.source_id='donation:'||p_request::text AND q.species IS NULL;
 IF e.points<=0 THEN RETURN 'no_points'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_member) THEN RETURN 'waiting_member'; END IF;
 -- Preserve the authoritative event time and never alter a closed period.
 s:=farm_v2_rank.cultivation_period_state('merit',e.occurred_at);
 IF s='closed' THEN RETURN 'already_closed'; ELSIF s='missing' THEN RETURN 'waiting_period'; END IF;
 PERFORM farm_v2_rank.record_score('merit',k,p_member,e.points,e.occurred_at);
 RETURN 'posted';
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.project_legacy_merit_donation(uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION farm_v2_rank.drain_legacy_merit_donations(p_limit integer DEFAULT 100)
RETURNS TABLE(source_id text,result text) LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $f$
DECLARE e record;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'limit 1..500' USING ERRCODE='22023'; END IF;
 IF NOT (SELECT rank_enabled FROM farm_v2_rank.merit_control) OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN; END IF;
 PERFORM farm_v2_rank.require_fresh_snapshots();
 IF NOT pg_try_advisory_xact_lock(1712211002,17408) THEN RETURN; END IF;
 FOR e IN SELECT d.user_id,d.request_id FROM public.farm_v2_merit_donations d
   JOIN farm_v2_rank.participants p ON p.member_id=d.user_id
   WHERE d.merit>0 AND farm_v2_rank.cultivation_period_state('merit',d.occurred_at)='open'
   AND NOT EXISTS(SELECT FROM farm_v2_rank.score_events s WHERE s.board='merit'
      AND s.source_key='legacy-merit-donation:'||d.user_id::text||':'||d.request_id::text)
   ORDER BY d.occurred_at,d.user_id,d.request_id LIMIT p_limit
 LOOP
   source_id:='legacy-merit-donation:'||e.user_id::text||':'||e.request_id::text;
   result:=farm_v2_rank.project_legacy_merit_donation(e.user_id,e.request_id);
   RETURN NEXT;
 END LOOP;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.drain_legacy_merit_donations(integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION farm_v2_rank.note_legacy_merit_donation() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $f$
BEGIN
 BEGIN
   PERFORM farm_v2_rank.project_legacy_merit_donation(NEW.user_id,NEW.request_id);
 EXCEPTION WHEN OTHERS THEN
   -- The immutable bank-backed receipt survives; the drain can retry safely.
   RAISE WARNING 'MERIT_RANK_DONATION_DEFERRED (%)',SQLSTATE;
 END;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.note_legacy_merit_donation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rank_note_legacy_merit_donation AFTER INSERT ON public.farm_v2_merit_donations FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.note_legacy_merit_donation();

CREATE OR REPLACE FUNCTION farm_v2_rank.note_native_merit_event() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $f$
BEGIN
 IF NEW.command->>'kind'='plantMountain' THEN
   BEGIN
     -- Validate the original canonical source, then use existing merit+aura projector.
     PERFORM 1 FROM farm_v2_rank.canonical_merit_receipts(NEW.member_id)
       WHERE source_id='mountain:'||NEW.id::text AND species=NEW.species;
     IF NOT FOUND THEN RAISE EXCEPTION 'MERIT_HISTORY_INCOMPLETE'; END IF;
     PERFORM farm_v2_rank.project_merit(NEW.id);
   EXCEPTION WHEN OTHERS THEN RAISE WARNING 'MERIT_RANK_MOUNTAIN_DEFERRED (%)',SQLSTATE;
   END;
 END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.note_native_merit_event() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rank_note_native_merit_event AFTER INSERT ON farm_v2_rank.merit_events FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.note_native_merit_event();

-- Only guard pending verified donation data, never write past ranks/awards.
CREATE OR REPLACE FUNCTION farm_v2_rank.guard_legacy_merit_finalization() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $f$
BEGIN
 IF NEW.finalized_at IS NOT NULL AND EXISTS (
   SELECT FROM public.farm_v2_merit_donations d
   WHERE d.occurred_at>=NEW.starts_at AND d.occurred_at<NEW.ends_at AND d.merit>0
    AND NOT EXISTS(SELECT FROM farm_v2_rank.score_events e JOIN farm_v2_rank.period_events pe ON pe.event_id=e.id
      WHERE e.board='merit' AND e.source_key='legacy-merit-donation:'||d.user_id::text||':'||d.request_id::text
      AND e.member_id=d.user_id AND e.points=d.merit AND e.occurred_at=d.occurred_at AND pe.period_id=NEW.id)
 ) THEN RAISE EXCEPTION 'pending verified Farm V2 donation prevents finalization' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.guard_legacy_merit_finalization() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rank_legacy_merit_guard_finalize BEFORE UPDATE OF finalized_at ON farm_v2_rank.periods FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.guard_legacy_merit_finalization();
