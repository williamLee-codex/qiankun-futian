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
