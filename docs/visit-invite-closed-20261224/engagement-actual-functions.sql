CREATE OR REPLACE FUNCTION farm_v2_rank.display_rating(p_species integer, p_grade_index integer)
 RETURNS smallint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE
   WHEN p_species BETWEEN 1 AND 3 THEN (ARRAY[1,2,3,5,8,12]::smallint[])[p_grade_index]
   WHEN p_species BETWEEN 4 AND 5 THEN (ARRAY[2,4,6,10,16,24]::smallint[])[p_grade_index]
   WHEN p_species=6 THEN (ARRAY[3,6,9,15,24,36]::smallint[])[p_grade_index]
 END;
$function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.display_values(p_warehouse jsonb)
 RETURNS smallint[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 WITH pots AS (
   SELECT v FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_warehouse->'workshop'->'pots')='array'
                                             THEN p_warehouse->'workshop'->'pots' ELSE '[]'::jsonb END) v
 ), ids AS (
   SELECT v->'id' AS pot_id FROM pots WHERE jsonb_typeof(v->'id')='string'
      AND v->>'id' ~ '[^[:space:]]' GROUP BY v->'id' HAVING count(*)=1
 ), displayed_pots AS (
   SELECT v,CASE WHEN jsonb_typeof(v->'species')='number' THEN (v->>'species')::numeric END AS species
   FROM pots JOIN ids ON ids.pot_id=v->'id' WHERE v->'displayed'='true'::jsonb
 ), candidate AS (
   SELECT species::integer AS species,
      farm_v2_rank.display_rating(species::integer,
        array_position(ARRAY['黃','玄','地','天','仙','神'],replace(v->>'grade','黄','黃'))) AS value
   FROM displayed_pots WHERE species IN (1,2,3,4,5,6)
 ), unique_species AS (
   SELECT c.species,max(c.value) AS value FROM candidate c WHERE c.value IS NOT NULL
   GROUP BY c.species HAVING count(*)=1
 )
 SELECT array_agg(coalesce(c.value,0::smallint) ORDER BY s)
 FROM generate_series(1,6) s LEFT JOIN unique_species c ON c.species=s;
$function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.engagement_day(p_at timestamp with time zone)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT ((p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date;
$function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.friend_capacity_at(p_actor uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT (CASE (farm_v2_rank.display_values(warehouse_state))[3]
     WHEN 1 THEN 35 WHEN 2 THEN 40 WHEN 3 THEN 45 WHEN 5 THEN 50 WHEN 8 THEN 60 WHEN 12 THEN 80 ELSE 30 END)
 FROM public.farm_v2_player_state WHERE user_id=p_actor::text;
$function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.require_fresh_snapshots()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'rank operations require READ COMMITTED' USING ERRCODE='25001';
  END IF;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.eligible_social_pair(p_actor uuid, p_peer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF p_actor IS NULL OR p_peer IS NULL OR p_actor=p_peer OR to_regclass('public.platform_friendships') IS NULL THEN RETURN false; END IF;
 RETURN EXISTS(SELECT FROM public.platform_friendships f
    WHERE f.user_a_id=least(p_actor,p_peer) AND f.user_b_id=greatest(p_actor,p_peer)
      AND f.status='active' AND f.blocked_by_user_id IS NULL)
 AND NOT EXISTS(SELECT FROM farm_v2_rank.social_verified_exclusions x
    WHERE x.pair_low=least(p_actor,p_peer) AND x.pair_high=greatest(p_actor,p_peer))
 AND (SELECT count(*)=2 FROM public.farm_v2_player_state WHERE user_id IN(p_actor::text,p_peer::text));
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.record_score(p_board text, p_source text, p_member uuid, p_points bigint, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE prior farm_v2_rank.score_events; cycle record; ids bigint[] := '{}'; new_event bigint;
BEGIN
  IF NOT EXISTS (SELECT FROM farm_v2_rank.rules WHERE board=p_board AND weight > 0)
     OR p_at IS NULL OR NOT isfinite(p_at) OR p_at > clock_timestamp() THEN
    RAISE EXCEPTION 'unrecognized scoring board or invalid authoritative time' USING ERRCODE='22023';
  END IF;
  IF p_points IS NULL OR p_points <= 0 THEN
    RAISE EXCEPTION 'positive scoring units required' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
  SELECT * INTO prior FROM farm_v2_rank.score_events WHERE board=p_board AND source_key=p_source;
  IF FOUND THEN
    IF (prior.member_id,prior.points,prior.occurred_at) IS DISTINCT FROM (p_member,p_points,p_at) THEN
      RAISE EXCEPTION 'score receipt conflicts with stored authoritative facts' USING ERRCODE='23505';
    END IF;
    RETURN false;
  END IF;
  IF NOT (SELECT scoring_enabled FROM farm_v2_rank.control FOR SHARE) THEN
    RAISE EXCEPTION 'Farm V2 ranking writes paused' USING ERRCODE='55000';
  END IF;
  FOR cycle IN
    SELECT p.id,p.finalized_at FROM farm_v2_rank.periods p
    JOIN farm_v2_rank.rules r ON r.kind=p.kind AND r.board=p_board
    WHERE p.starts_at <= p_at AND p_at < p.ends_at ORDER BY p.id FOR SHARE OF p
  LOOP
    IF cycle.finalized_at IS NOT NULL THEN
      RAISE EXCEPTION 'score receipt would modify settled period' USING ERRCODE='55000';
    END IF;
    ids := array_append(ids,cycle.id);
  END LOOP;
  IF cardinality(ids) <> (SELECT count(*) FROM farm_v2_rank.rules WHERE board=p_board AND weight>0) THEN
    RAISE EXCEPTION 'an eligible period is not configured for score receipt' USING ERRCODE='55000';
  END IF;
  INSERT INTO farm_v2_rank.score_events(board,source_key,member_id,points,occurred_at)
    VALUES (p_board,p_source,p_member,p_points,p_at)
    ON CONFLICT (board,source_key) DO NOTHING RETURNING id INTO new_event;
  IF new_event IS NULL THEN
    SELECT * INTO STRICT prior FROM farm_v2_rank.score_events WHERE board=p_board AND source_key=p_source;
    IF (prior.member_id,prior.points,prior.occurred_at) IS DISTINCT FROM (p_member,p_points,p_at) THEN
      RAISE EXCEPTION 'concurrent scoring receipt has different facts' USING ERRCODE='23505';
    END IF;
    RETURN false;
  END IF;
  INSERT INTO farm_v2_rank.period_events(period_id,event_id) SELECT unnest(ids), new_event;
  RETURN true;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.queue_engagement(p_actor uuid, p_kind text, p_token text, p_at timestamp with time zone, p_peer uuid DEFAULT NULL::uuid, p_rating integer DEFAULT NULL::integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE cfg farm_v2_rank.engagement_control; b text; v int; cap int; d date; k text;
BEGIN
 IF p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_at>clock_timestamp() THEN RETURN false; END IF;
 b:=CASE WHEN p_kind IN('new','active','farmer_visit','borrow','assist','invite') THEN 'social' ELSE 'practice' END;
 SELECT * INTO STRICT cfg FROM farm_v2_rank.engagement_control;
 IF cfg.go_live_at IS NULL OR p_at<cfg.go_live_at OR
    (b='social' AND NOT cfg.social_enabled) OR (b='practice' AND NOT cfg.practice_enabled) THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 SELECT * INTO STRICT cfg FROM farm_v2_rank.engagement_control;
 IF (b='social' AND NOT cfg.social_enabled) OR (b='practice' AND NOT cfg.practice_enabled) THEN RETURN false; END IF;
 d:=farm_v2_rank.engagement_day(p_at);
 CASE WHEN b='social' THEN
   IF NOT farm_v2_rank.eligible_social_pair(p_actor,p_peer) THEN RETURN false; END IF;
   cap:=farm_v2_rank.friend_capacity_at(p_actor);
   IF cap IS NULL THEN RETURN false; END IF;
   v:=CASE p_kind WHEN 'new' THEN 10 WHEN 'active' THEN 10 WHEN 'farmer_visit' THEN 2 ELSE 1 END;
   k:=CASE WHEN p_kind='new' THEN p_peer::text ELSE p_peer::text||':'||d::text END;
 ELSE
   IF p_peer IS NOT NULL OR p_token IS NULL OR p_token !~ '^[A-Za-z0-9:._/-]{1,160}$' THEN RETURN false; END IF;
   k:=p_token;
   v:=CASE p_kind WHEN 'signin' THEN CASE WHEN p_rating IN (5,10) THEN p_rating END
      WHEN 'perfect' THEN 100 WHEN 'daily_task' THEN 2
      WHEN 'milestone' THEN CASE p_rating WHEN 30 THEN 3 WHEN 60 THEN 5 WHEN 100 THEN 10 END
      WHEN 'weekly_task' THEN 10 WHEN 'weekly_all' THEN 30 END;
 END CASE;
 IF v IS NULL THEN RETURN false; END IF;
 INSERT INTO farm_v2_rank.engagement_events(actor,peer,board,kind,token,game_day,occurred_at,nominal,friend_cap)
   VALUES(p_actor,p_peer,b,p_kind,k,d,p_at,v,cap) ON CONFLICT(actor,kind,token) DO NOTHING;
 RETURN FOUND;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.drain_engagement(p_limit integer DEFAULT 100)
 RETURNS TABLE(event_id bigint, result text, points integer)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE e record; matched record; n int; all_points int; same_group int; per_pair int; gain int;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'limit must be 1..500'; END IF;
 -- Serialize against the short committed source transactions; no public game-row locks.
 IF NOT pg_try_advisory_xact_lock(1712211002,17408) THEN RETURN; END IF;
 IF NOT (SELECT intake_enabled FROM farm_v2_rank.engagement_control) OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN; END IF;
 FOR e IN SELECT a.* FROM farm_v2_rank.engagement_events a JOIN farm_v2_rank.participants p ON p.member_id=a.actor
   WHERE a.disposition='pending' ORDER BY a.occurred_at,a.id LIMIT p_limit
 LOOP
   event_id:=e.id; points:=0;
   SELECT count(*) AS n,coalesce(bool_or(p.finalized_at IS NOT NULL),false) AS closed INTO matched
   FROM farm_v2_rank.periods p JOIN farm_v2_rank.rules r ON r.kind=p.kind AND r.board=e.board
   WHERE p.starts_at<=e.occurred_at AND e.occurred_at<p.ends_at;
   n:=CASE WHEN e.board='practice' THEN 1 ELSE 2 END;
   IF matched.closed THEN result:='closed';
   ELSIF matched.n<>n THEN EXIT; -- Do not reorder later evidence past a missing schedule.
   ELSIF e.board='social' AND EXISTS(SELECT FROM farm_v2_rank.social_verified_exclusions x
       WHERE x.pair_low=least(e.actor,e.peer) AND x.pair_high=greatest(e.actor,e.peer)) THEN result:='excluded';
   ELSE
     gain:=e.nominal;
     IF e.board='social' THEN
       SELECT coalesce(sum(a.credited),0),
          coalesce(sum(a.credited) FILTER (WHERE
            (e.kind IN('new','active') AND a.kind IN('new','active')) OR
            (e.kind='invite' AND a.kind='invite') OR
            (e.kind IN('farmer_visit','borrow','assist') AND a.kind IN('farmer_visit','borrow','assist'))),0),
          coalesce(sum(a.credited) FILTER (WHERE a.peer=e.peer AND a.kind IN('farmer_visit','borrow','assist')),0)
       INTO all_points,same_group,per_pair
       FROM farm_v2_rank.engagement_events a WHERE a.actor=e.actor AND a.board='social'
         AND a.game_day=e.game_day AND a.credited>0;
       gain:=greatest(0,least(gain,e.friend_cap*13-all_points,
         e.friend_cap*(CASE WHEN e.kind IN('new','active') THEN 10 WHEN e.kind='invite' THEN 1 ELSE 2 END)-same_group,
         CASE WHEN e.kind IN('farmer_visit','borrow','assist') THEN 2-per_pair ELSE gain END));
     END IF;
     IF gain>0 THEN
       PERFORM farm_v2_rank.record_score(e.board,'engage:'||e.id,e.actor,gain,e.occurred_at);
       result:='applied'; points:=gain;
     ELSE result:='capped'; END IF;
   END IF;
   UPDATE farm_v2_rank.engagement_events SET disposition=result,credited=points WHERE id=e.id;
   RETURN NEXT;
 END LOOP;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.engagement_friend_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a uuid; t uuid; k text; at_time timestamptz;
BEGIN
 IF NEW.transaction_state<>'COMPLETED' OR NEW.response->'successful' IS DISTINCT FROM 'true'::jsonb
  OR NEW.action !~ '^FRIEND:(BORROW|ASSIST):[a-f0-9-]{36}:[2-5]$' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 IF NOT (SELECT social_enabled FROM farm_v2_rank.engagement_control) THEN RETURN NEW; END IF;
 BEGIN a:=NEW.user_id::uuid; t:=split_part(NEW.action,':',3)::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN NEW; END;
 k:=lower(split_part(NEW.action,':',2)); at_time:=clock_timestamp();
 PERFORM farm_v2_rank.queue_engagement(a,k,NULL,at_time,t);
 PERFORM farm_v2_rank.queue_engagement(t,'active',NULL,at_time,a);
 RETURN NEW;
END $function$
;
