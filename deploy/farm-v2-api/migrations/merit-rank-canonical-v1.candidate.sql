BEGIN;
-- Candidate only: exact production fingerprints; no gate is opened by this migration.
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $preflight$
BEGIN
 IF to_regprocedure('farm_v2_rank.leaderboard(bigint,text)') IS NULL OR md5(pg_get_functiondef(to_regprocedure('farm_v2_rank.leaderboard(bigint,text)'))) IS DISTINCT FROM '8393187c7978c767d9dd51219b71250b' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: farm_v2_rank.leaderboard(bigint,text)'; END IF;
 IF to_regprocedure('public.farm_v2_rank_read_board(uuid,text,text,text)') IS NULL OR md5(pg_get_functiondef(to_regprocedure('public.farm_v2_rank_read_board(uuid,text,text,text)'))) IS DISTINCT FROM 'dfaceceb3bcd621e58368bd723e4154a' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: public.farm_v2_rank_read_board(uuid,text,text,text)'; END IF;
 IF to_regprocedure('public.farm_v2_rank_mail_maintenance()') IS NULL OR md5(pg_get_functiondef(to_regprocedure('public.farm_v2_rank_mail_maintenance()'))) IS DISTINCT FROM '48a8ebb60a206f11d8c21bd9a9e6c0cd' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: public.farm_v2_rank_mail_maintenance()'; END IF;
 IF to_regprocedure('farm_v2_rank.project_merit(bigint)') IS NULL OR md5(pg_get_functiondef(to_regprocedure('farm_v2_rank.project_merit(bigint)'))) IS DISTINCT FROM 'cdc2bc96fbdceefcdd53056287ff74a6' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: farm_v2_rank.project_merit(bigint)'; END IF;
 IF to_regprocedure('farm_v2_rank.drain_merit(integer)') IS NULL OR md5(pg_get_functiondef(to_regprocedure('farm_v2_rank.drain_merit(integer)'))) IS DISTINCT FROM 'c841330dbc9ea07f802b9372bc15d3cf' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: farm_v2_rank.drain_merit(integer)'; END IF;
 IF to_regprocedure('farm_v2_rank.record_score(text,text,uuid,bigint,timestamp with time zone)') IS NULL OR md5(pg_get_functiondef(to_regprocedure('farm_v2_rank.record_score(text,text,uuid,bigint,timestamp with time zone)'))) IS DISTINCT FROM '3724dae6a2b4648866b31f82d02a1113' THEN RAISE EXCEPTION 'MERIT_RANK_SOURCE_MISMATCH: farm_v2_rank.record_score(text,text,uuid,bigint,timestamp with time zone)'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.merit_control WHERE NOT game_enabled AND NOT rank_enabled) THEN RAISE EXCEPTION 'MERIT_RANK_GATE_NOT_CLOSED'; END IF;
 IF to_regprocedure('farm_v2_rank.canonical_merit_receipts(uuid)') IS NULL THEN RAISE EXCEPTION 'MERIT_CANONICAL_RECEIPT_MIGRATION_REQUIRED'; END IF;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgname IN('rank_note_legacy_merit_donation','rank_note_native_merit_event','rank_legacy_merit_guard_finalize')) THEN RAISE EXCEPTION 'MERIT_RANK_TRIGGER_ALREADY_EXISTS'; END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION farm_v2_rank.leaderboard(p_period bigint, p_board text)
 RETURNS TABLE(place integer, min_units bigint, member_id uuid, score_units numeric, reached_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE cycle farm_v2_rank.periods; first_min integer; max_place integer;
        factor bigint := CASE WHEN p_board='total' THEN 1440000 ELSE 1 END;
        rates constant integer[] := ARRAY[100,90,80,75,70,65,60,55,50,45,40,38,36,34,32,30,28,26,24,22];
BEGIN
  SELECT * INTO STRICT cycle FROM farm_v2_rank.periods WHERE id=p_period;
  IF NOT EXISTS (SELECT FROM farm_v2_rank.boards WHERE board=p_board) OR p_board='peak' THEN
    RAISE EXCEPTION 'not a periodic board' USING ERRCODE='22023';
  END IF;
  IF cycle.finalized_at IS NOT NULL THEN
    RETURN QUERY SELECT r.place,r.min_units,r.member_id,r.score_units,r.reached_at
      FROM farm_v2_rank.results r WHERE r.period_id=p_period AND r.board=p_board ORDER BY r.place;
    RETURN;
  END IF;
  SELECT r.threshold INTO first_min FROM farm_v2_rank.rules r WHERE r.kind=cycle.kind AND r.board=p_board;
  IF NOT FOUND THEN RETURN; END IF;
  max_place := CASE WHEN p_board='merit' OR cycle.kind='week' THEN 10 ELSE 20 END;
  RETURN QUERY
    WITH RECURSIVE running AS (
      SELECT e.member_id AS person,e.board,e.occurred_at,r.threshold,r.weight,
             sum(e.points) OVER (PARTITION BY e.member_id,e.board ORDER BY e.occurred_at,e.id) AS running_points
      FROM farm_v2_rank.period_events pe
      JOIN farm_v2_rank.score_events e ON e.id=pe.event_id
      JOIN farm_v2_rank.participants a ON a.member_id=e.member_id
      JOIN farm_v2_rank.rules r ON r.kind=cycle.kind AND r.board=e.board
      WHERE pe.period_id=p_period AND (p_board='total' OR e.board=p_board)
        -- Participation determines placement only; independent Total uses its own
        -- eligibility and the member's valid raw scores whether or not listed elsewhere.
        AND (NOT a.is_test OR EXISTS (
          SELECT FROM farm_v2_rank.test_eligibility t
          WHERE t.member_id=e.member_id AND t.kind=cycle.kind AND t.board=p_board
        ))
    ), components AS (
      SELECT x.person,x.board,max(x.running_points) AS raw_points,
             least(max(x.running_points),x.threshold) * (1440000 / x.threshold) * x.weight * 100 AS exact_total_units,
             max(x.occurred_at) AS raw_at,
             coalesce(min(x.occurred_at) FILTER (WHERE x.running_points>=x.threshold),max(x.occurred_at)) AS capped_at
      FROM running x GROUP BY x.person,x.board,x.threshold,x.weight
    ), candidates AS (
      SELECT c.person,
             CASE WHEN p_board='total' THEN sum(c.exact_total_units) ELSE sum(c.raw_points) END AS units,
             CASE WHEN p_board='total' THEN max(c.capped_at) ELSE max(c.raw_at) END AS reached
      FROM components c GROUP BY c.person
      ORDER BY units DESC,reached,c.person LIMIT max_place
    ), positions AS (
      SELECT n AS slot, CASE WHEN p_board='merit' THEN
        (ARRAY[1500,1400,1300,1250,1200,1150,1100,1000,950,900]::bigint[])[n] * CASE WHEN cycle.kind='season' THEN 6 ELSE 1 END
        ELSE ((first_min::bigint*rates[n]+50)/100)*factor END AS threshold_units
      FROM generate_series(1,max_place) n
    ), slots AS (
      SELECT 0 AS slot,0::bigint AS threshold_units,NULL::uuid AS person,NULL::numeric AS units,
             NULL::timestamptz AS reached,ARRAY[]::uuid[] AS used
      UNION ALL
      SELECT k.slot,k.threshold_units,p.person,p.units,p.reached,
             CASE WHEN p.person IS NULL THEN s.used ELSE array_append(s.used,p.person) END
      FROM slots s JOIN positions k ON k.slot=s.slot+1
      LEFT JOIN LATERAL (
        SELECT c.person,c.units,c.reached FROM candidates c
        WHERE c.units>=k.threshold_units AND NOT(c.person=ANY(s.used))
        ORDER BY c.units DESC,c.reached,c.person LIMIT 1
      ) p ON true
    )
    SELECT s.slot,s.threshold_units,s.person,s.units,s.reached FROM slots s WHERE s.slot>0 ORDER BY s.slot;
END $function$


;
CREATE OR REPLACE FUNCTION public.farm_v2_rank_read_board(p_viewer uuid, p_kind text, p_board text, p_cycle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE picked farm_v2_rank.periods%ROWTYPE;
        periods jsonb;
        seats jsonb := '[]'::jsonb;
        now_at timestamptz := statement_timestamp();
        mine jsonb;
        own_units numeric;
        prior_units numeric;
        first_required numeric;
        min_required numeric;
        countdown bigint := NULL;
BEGIN
 IF p_viewer IS NULL OR
    NOT EXISTS(SELECT FROM farm_v2_rank.rules WHERE kind=p_kind AND board=p_board) OR
    (p_cycle IS NOT NULL AND p_cycle !~ '^[A-Za-z0-9_-]{1,50}$') THEN
  RETURN NULL;
 END IF;

 IF p_cycle IS NULL THEN
   SELECT * INTO picked FROM farm_v2_rank.periods
    WHERE kind=p_kind AND finalized_at IS NULL AND starts_at <= now_at AND now_at < ends_at;
 ELSE
   SELECT * INTO picked FROM farm_v2_rank.periods
    WHERE kind=p_kind AND cycle_key=p_cycle AND finalized_at IS NOT NULL;
   IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',h.cycle_key,'startsAt',h.starts_at,'endsAt',h.ends_at)
       ORDER BY h.ends_at DESC),'[]'::jsonb)
  INTO periods FROM (
    SELECT p.cycle_key,p.starts_at,p.ends_at FROM farm_v2_rank.periods p
    WHERE p.kind=p_kind AND p.finalized_at IS NOT NULL
    ORDER BY p.ends_at DESC LIMIT 30
  ) h;
 IF picked.id IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object(
       'place',r.place,'minimum',r.min_units::text,'score',r.score_units::text,
       'vacant',r.member_id IS NULL,'mine',coalesce(r.member_id=p_viewer,false)
     ) ORDER BY r.place),'[]'::jsonb)
     INTO seats FROM farm_v2_rank.leaderboard(picked.id,p_board) r;

   SELECT value INTO mine FROM jsonb_array_elements(seats) WHERE (value->>'mine')::boolean;
   IF picked.finalized_at IS NOT NULL THEN
     -- Historic score remains as settled. Do not project an old personal score
     -- by re-checking currently mutable eligibility.
     own_units := (mine->>'score')::numeric;
   ELSE
     countdown := greatest(0,floor(extract(epoch FROM picked.ends_at-now_at)))::bigint;
     IF EXISTS (
       SELECT FROM farm_v2_rank.participants a WHERE a.member_id=p_viewer
       AND (NOT a.is_test OR EXISTS (
         SELECT FROM farm_v2_rank.test_eligibility t
          WHERE t.member_id=p_viewer AND t.kind=p_kind AND t.board=p_board
       ))
     ) THEN
       -- Personal points for an eligible unplaced account. Weighted total uses
       -- the same base units/cap as the existing authoritative ranking.
       SELECT coalesce(sum(CASE WHEN p_board='total'
          THEN least(c.raw,c.threshold)*(1440000/c.threshold)*c.weight*100
          ELSE c.raw END),0)
       INTO own_units FROM (
         SELECT sum(e.points) AS raw,r.threshold,r.weight
           FROM farm_v2_rank.period_events pe
           JOIN farm_v2_rank.score_events e ON e.id=pe.event_id
           JOIN farm_v2_rank.rules r ON r.kind=p_kind AND r.board=e.board
          WHERE pe.period_id=picked.id AND e.member_id=p_viewer
            AND (p_board='total' OR e.board=p_board)
          GROUP BY r.board,r.threshold,r.weight
       ) c;
       min_required := (seats->-1->>'minimum')::numeric;
       first_required := coalesce((seats->0->>'score')::numeric,(seats->0->>'minimum')::numeric);
       IF mine IS NOT NULL THEN
         prior_units := (seats->((mine->>'place')::integer-2)->>'score')::numeric;
         IF (mine->>'place')::integer=1 THEN prior_units := NULL; END IF;
       END IF;
     ELSIF p_board='merit' AND EXISTS (SELECT FROM farm_v2_rank.participants WHERE member_id=p_viewer) THEN
       -- A registered test participant can see their true private merit score without obtaining a public ranking or reward eligibility.
       SELECT coalesce(sum(e.points),0) INTO own_units
       FROM farm_v2_rank.period_events pe JOIN farm_v2_rank.score_events e ON e.id=pe.event_id
       WHERE pe.period_id=picked.id AND e.member_id=p_viewer AND e.board='merit';
     END IF;
   END IF;
 END IF;
 RETURN jsonb_build_object(
   'kind',p_kind,'board',p_board,'scale',CASE WHEN p_board='total' THEN 1440000 ELSE 1 END,
   'period',CASE WHEN picked.id IS NOT NULL THEN jsonb_build_object(
      'key',picked.cycle_key,'startsAt',picked.starts_at,'endsAt',picked.ends_at,'settled',picked.finalized_at IS NOT NULL
   ) ELSE NULL END,
   'slots',seats,'history',periods,
   'personal',jsonb_build_object('place',(mine->>'place')::integer,'score',own_units::text,
     'toMinimum',CASE WHEN min_required IS NOT NULL THEN greatest(0,min_required-own_units)::text END,
     'toPrevious',CASE WHEN prior_units IS NOT NULL THEN greatest(0,prior_units-own_units)::text END,
     'toFirst',CASE WHEN first_required IS NOT NULL THEN greatest(0,first_required-own_units)::text END,
     'remainingSeconds',countdown)
 );
END $function$


;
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
DO $postflight$ BEGIN
 IF (SELECT rank_enabled FROM farm_v2_rank.merit_control) THEN RAISE EXCEPTION 'MERIT_RANK_GATE_NOT_CLOSED'; END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgname IN('rank_note_legacy_merit_donation','rank_note_native_merit_event','rank_legacy_merit_guard_finalize'))<>3 THEN RAISE EXCEPTION 'MERIT_RANK_WIRING_INCOMPLETE'; END IF;
 -- New routines must not be callable by anonymous/authenticated roles.
 IF has_function_privilege('anon','farm_v2_rank.project_legacy_merit_donation(uuid,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_rank.drain_legacy_merit_donations(integer)','EXECUTE') THEN RAISE EXCEPTION 'MERIT_RANK_ACL_REGRESSION'; END IF;
END $postflight$;
COMMIT;