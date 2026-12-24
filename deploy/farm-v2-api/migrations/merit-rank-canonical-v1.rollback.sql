BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN IF (SELECT rank_enabled FROM farm_v2_rank.merit_control) THEN RAISE EXCEPTION 'Close merit ranking first; no rollback of genuine score history'; END IF; END $guard$;
DROP TRIGGER IF EXISTS rank_note_legacy_merit_donation ON public.farm_v2_merit_donations;
DROP TRIGGER IF EXISTS rank_note_native_merit_event ON farm_v2_rank.merit_events;
DROP TRIGGER IF EXISTS rank_legacy_merit_guard_finalize ON farm_v2_rank.periods;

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
  max_place := CASE WHEN cycle.kind='week' THEN 10 ELSE 20 END;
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
      SELECT n AS slot,((first_min::bigint*rates[n]+50)/100)*factor AS threshold_units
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
DROP FUNCTION IF EXISTS farm_v2_rank.guard_legacy_merit_finalization();
DROP FUNCTION IF EXISTS farm_v2_rank.note_native_merit_event();
DROP FUNCTION IF EXISTS farm_v2_rank.note_legacy_merit_donation();
DROP FUNCTION IF EXISTS farm_v2_rank.drain_legacy_merit_donations(integer);
DROP FUNCTION IF EXISTS farm_v2_rank.project_legacy_merit_donation(uuid,uuid);
COMMIT;
-- Never delete or reverse score_events/period_events, donations, planting, or frozen results.