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
