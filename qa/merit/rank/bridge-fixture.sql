CREATE SCHEMA farm_v2_rank;
CREATE SCHEMA farm_v2_bank;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE farm_v2_rank.periods(id bigint PRIMARY KEY,kind text,cycle_key text,starts_at timestamptz,ends_at timestamptz,finalized_at timestamptz);
CREATE TABLE farm_v2_rank.rules(kind text,board text,threshold integer,weight integer,PRIMARY KEY(kind,board));
CREATE TABLE farm_v2_rank.participants(member_id uuid PRIMARY KEY,is_test boolean);
CREATE TABLE farm_v2_rank.control(singleton bool PRIMARY KEY, scoring_enabled bool,reward_enabled bool);
INSERT INTO farm_v2_rank.control VALUES (true,true,false);
CREATE TABLE farm_v2_rank.merit_control(singleton bool PRIMARY KEY,game_enabled bool,rank_enabled bool,starts_at timestamptz);
INSERT INTO farm_v2_rank.merit_control VALUES (true,false,true,NULL);
CREATE TABLE farm_v2_rank.score_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,board text,source_key text,member_id uuid,points bigint, occurred_at timestamptz, recorded_at timestamptz DEFAULT now(), UNIQUE(board,source_key));
CREATE TABLE farm_v2_rank.period_events(period_id bigint,event_id bigint,PRIMARY KEY(period_id,event_id));
CREATE TABLE farm_v2_rank.merit_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,member_id uuid,request_id text,command jsonb,occurred_at timestamptz,species smallint,pot_id text,wallet_receipt uuid,donation_month date,coins integer,points bigint,aura integer,total_after numeric,response jsonb);
CREATE TABLE farm_v2_rank.merit_projection(event_id bigint PRIMARY KEY,status text,checked_at timestamptz DEFAULT now());
CREATE TABLE public.farm_v2_merit_mountains(user_id uuid);
CREATE TABLE public.farm_v2_merit_donations(user_id uuid,request_id uuid,coins int,merit int,month date,carry smallint,occurred_at timestamptz,receipt jsonb,PRIMARY KEY(user_id,request_id));
CREATE TABLE farm_v2_bank.ledger(id uuid PRIMARY KEY,user_id uuid,request_key text,amount integer,direction text,reason text,reference text);
CREATE FUNCTION farm_v2_rank.merit_plant_points(species integer) RETURNS integer LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT (ARRAY[500,600,750,1000,1500,3000])[species] $$;
CREATE FUNCTION farm_v2_rank.merit_plant_aura(species integer) RETURNS integer LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT (ARRAY[12,12,12,24,24,36])[species] $$;
-- Test fixture only, snapshot integrity is independently checked on production preflight.
CREATE FUNCTION farm_v2_rank.require_fresh_snapshots() RETURNS void LANGUAGE plpgsql AS $$ BEGIN NULL; END $$;
INSERT INTO farm_v2_rank.periods VALUES (1,'week','2026-W52','2026-12-20 21:00Z','2026-12-27 21:00Z',NULL),(2,'season','2026-Q4','2026-10-01 00:00Z','2027-01-01 00:00Z',NULL),(3,'week','closed','2026-12-10 00:00Z','2026-12-17 00:00Z','2026-12-18 00:00Z');
INSERT INTO farm_v2_rank.rules VALUES ('week','merit',500,15),('season','merit',4000,10),('week','aura',24,5),('season','aura',192,5);
INSERT INTO farm_v2_rank.participants VALUES ('00000000-0000-0000-0000-000000000001',false);

CREATE OR REPLACE FUNCTION farm_v2_rank.cultivation_period_state(p_board text, p_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE WHEN coalesce(bool_or(p.finalized_at IS NOT NULL),false) THEN 'closed'
    WHEN count(*)<>2 THEN 'missing' ELSE 'open' END
 FROM farm_v2_rank.periods p JOIN farm_v2_rank.rules r ON r.kind=p.kind AND r.board=p_board
 WHERE p.starts_at<=p_at AND p_at<p.ends_at;
$function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.drain_merit(p_limit integer DEFAULT 100)
 RETURNS TABLE(event_id bigint, result text)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE e bigint;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'limit 1..500' USING ERRCODE='22023'; END IF;
 PERFORM farm_v2_rank.require_fresh_snapshots();
 IF NOT pg_try_advisory_xact_lock(1712211012,0) THEN RETURN; END IF;
 IF NOT (SELECT rank_enabled FROM farm_v2_rank.merit_control) OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN; END IF;
 FOR e IN SELECT a.id FROM farm_v2_rank.merit_events a LEFT JOIN farm_v2_rank.merit_projection p ON p.event_id=a.id
  WHERE (a.points>0 OR a.aura>0) AND (p.status IS NULL OR p.status IN ('waiting_member','waiting_period'))
  ORDER BY p.checked_at NULLS FIRST,a.occurred_at,a.id LIMIT p_limit
 LOOP
   event_id:=e; result:=farm_v2_rank.project_merit(e); RETURN NEXT;
 END LOOP;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.guard_merit_finalization()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF NEW.finalized_at IS NOT NULL AND EXISTS(
  SELECT FROM farm_v2_rank.merit_events e LEFT JOIN farm_v2_rank.merit_projection p ON p.event_id=e.id
   WHERE e.occurred_at>=NEW.starts_at AND e.occurred_at<NEW.ends_at AND (e.points>0 OR e.aura>0)
    AND (p.status IS NULL OR p.status IN ('waiting_member','waiting_period'))
 ) THEN RAISE EXCEPTION 'pending Farm V2 merit prevents finalization' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.project_merit(p_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE e farm_v2_rank.merit_events; s text; a text; m text; old text; public_score boolean;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-merit-event:'||p_id::text,1));
 SELECT status INTO old FROM farm_v2_rank.merit_projection WHERE event_id=p_id;
 IF old IN ('posted','no_points','already_closed') THEN RETURN old; END IF;
 SELECT rank_enabled INTO public_score FROM farm_v2_rank.merit_control;
 IF NOT public_score OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN 'paused'; END IF;
 SELECT * INTO STRICT e FROM farm_v2_rank.merit_events WHERE id=p_id;
 IF e.points=0 AND e.aura=0 THEN s:='no_points';
 ELSIF NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=e.member_id) THEN s:='waiting_member';
 ELSE
   m:=CASE WHEN e.points=0 THEN 'open' ELSE farm_v2_rank.cultivation_period_state('merit',e.occurred_at) END;
   a:=CASE WHEN e.aura=0 THEN 'open' ELSE farm_v2_rank.cultivation_period_state('aura',e.occurred_at) END;
   IF a='closed' OR m='closed' THEN s:='already_closed';
   ELSIF a='missing' OR m='missing' THEN s:='waiting_period';
   ELSE
      IF e.points>0 THEN PERFORM farm_v2_rank.record_score('merit','merit-event:'||e.id,e.member_id,e.points,e.occurred_at); END IF;
      IF e.aura>0 THEN PERFORM farm_v2_rank.record_score('aura','mountain-event:'||e.id,e.member_id,e.aura,e.occurred_at); END IF;
      s:='posted';
   END IF;
 END IF;
 INSERT INTO farm_v2_rank.merit_projection(event_id,status) VALUES(p_id,s)
 ON CONFLICT(event_id) DO UPDATE SET status=excluded.status,checked_at=clock_timestamp();
 RETURN s;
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
CREATE OR REPLACE FUNCTION farm_v2_rank.set_merit_control(p_game boolean, p_rank boolean, p_start timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE previous timestamptz;
BEGIN
  PERFORM farm_v2_rank.require_fresh_snapshots();
  PERFORM pg_advisory_xact_lock(1712211002,17408);
  SELECT starts_at INTO STRICT previous FROM farm_v2_rank.merit_control FOR UPDATE;
  IF previous IS NOT NULL AND p_start IS NOT NULL AND previous IS DISTINCT FROM p_start
  THEN RAISE EXCEPTION 'merit cutover already set' USING ERRCODE='55000'; END IF;
  UPDATE farm_v2_rank.merit_control SET game_enabled=p_game,rank_enabled=p_rank,starts_at=coalesce(previous,p_start);
END $function$
;
