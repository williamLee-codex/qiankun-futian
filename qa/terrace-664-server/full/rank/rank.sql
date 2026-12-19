
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.receipt') IS NULL
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN('terrace_rank_break_reader_qa','terrace_rank_break_settler_qa')
   AND NOT(rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))<>2
 THEN RAISE EXCEPTION 'BREAK_RANK_QA_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_rank_break_qa;
REVOKE ALL ON SCHEMA terrace_rank_break_qa FROM PUBLIC,anon,authenticated;
CREATE TABLE terrace_rank_break_qa.weeks(
 week_key date PRIMARY KEY, cutoff_at timestamptz NOT NULL, frozen_at timestamptz NOT NULL,
 digest jsonb NOT NULL CHECK(jsonb_typeof(digest)='object')
);
CREATE TABLE terrace_rank_break_qa.rows(
 week_key date NOT NULL REFERENCES terrace_rank_break_qa.weeks, player uuid NOT NULL,
 place int NOT NULL CHECK(place>=1), score bigint NOT NULL CHECK(score BETWEEN 1 AND 9891),
 scored_hits int NOT NULL CHECK(scored_hits BETWEEN 1 AND 63), tied boolean NOT NULL,
 PRIMARY KEY(week_key,player)
);
CREATE INDEX break_rank_page ON terrace_rank_break_qa.rows(week_key,place,player);
ALTER TABLE terrace_rank_break_qa.weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_rank_break_qa.rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_rank_break_qa FROM PUBLIC,anon,authenticated;

CREATE FUNCTION terrace_rank_break_qa.immutable_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'BREAK_SNAPSHOT_IMMUTABLE'; END $$;
CREATE TRIGGER break_week_immutable BEFORE UPDATE OR DELETE ON terrace_rank_break_qa.weeks FOR EACH ROW
 EXECUTE FUNCTION terrace_rank_break_qa.immutable_snapshot();
CREATE TRIGGER break_rows_immutable BEFORE UPDATE OR DELETE ON terrace_rank_break_qa.rows FOR EACH ROW
 EXECUTE FUNCTION terrace_rank_break_qa.immutable_snapshot();

CREATE FUNCTION terrace_rank_break_qa.protect_hit() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'BREAK_HIT_IMMUTABLE'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace_break/week/'||((NEW.week_key-date '2000-01-01')::text),0));
 IF EXISTS(SELECT FROM terrace_rank_break_qa.weeks WHERE week_key=NEW.week_key)
 THEN RAISE EXCEPTION 'BREAK_WEEK_FROZEN'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER break_hit_week_lock BEFORE INSERT OR UPDATE OR DELETE ON terrace_spirit_qa.hit FOR EACH ROW
 EXECUTE FUNCTION terrace_rank_break_qa.protect_hit();

CREATE FUNCTION terrace_rank_break_qa.safe_week(p_week date) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(p_week BETWEEN date '2000-01-01' AND date '2199-12-31' AND extract(isodow FROM p_week)=1,false)
$$;
CREATE FUNCTION terrace_rank_break_qa.covered(p_week date) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM farm_v2_terrace.week_runs w WHERE w.week_key=p_week AND w.sealed)
 AND NOT EXISTS(
   SELECT FROM farm_v2_terrace.week_runs w
    WHERE w.week_key=p_week AND w.sealed AND (
     NOT EXISTS(SELECT FROM terrace_spirit_qa.tile t WHERE t.week_key=w.week_key AND t.team_id=w.team_id)
     OR EXISTS(SELECT FROM farm_v2_terrace.obstacles o LEFT JOIN terrace_spirit_qa.tile x USING(team_id,week_key,layer,slot)
              WHERE (o.week_key,o.team_id)=(w.week_key,w.team_id) AND x.slot IS NULL)))
 AND NOT EXISTS(
   SELECT FROM terrace_spirit_qa.hit h LEFT JOIN terrace_tap_qa.receipt r USING(team_id,actor_id,request_id)
   WHERE h.week_key=p_week AND h.source='mark' AND (h.receipt->>'personal_points')::int>0
    AND (r.request_id IS NULL OR r.week_key<>p_week OR r.kind<>'mark' OR (r.receipt->>'personal_points') IS DISTINCT FROM (h.receipt->>'personal_points')))
$$;

CREATE FUNCTION terrace_rank_break_qa.rank_basis(p_week date)
RETURNS TABLE(player uuid, place int, score bigint, scored_hits int, tied boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH totals AS (
  SELECT h.actor_id, sum((h.receipt->>'personal_points')::int) AS points,count(*)::int AS strikes
  FROM terrace_spirit_qa.hit h JOIN terrace_tap_qa.receipt r USING(team_id,actor_id,request_id)
  WHERE h.week_key=p_week AND h.source='mark' AND h.receipt->>'status'='ok' AND (h.receipt->>'personal_points')::int>0
  GROUP BY h.actor_id
 )
 SELECT actor_id,rank() OVER(ORDER BY points DESC)::int,points,strikes,count(*) OVER(PARTITION BY points)>1
 FROM totals
$$;

CREATE FUNCTION terrace_rank_break_qa.close_week(p_week date,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cutoff timestamptz; out jsonb; total int; lead uuid;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF NOT terrace_rank_break_qa.safe_week(p_week) OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 cutoff:=((p_week+7+time '05:00') AT TIME ZONE 'Asia/Taipei');
 IF p_at<cutoff THEN RETURN jsonb_build_object('status','not_due'); END IF;
 -- The same week lock used by the hit writer. Do not acquire team locks here:
 -- writers already hold those before taking the shared week lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_break/week/'||((p_week-date '2000-01-01')::text),0));
 SELECT digest INTO out FROM terrace_rank_break_qa.weeks WHERE week_key=p_week;
 IF FOUND THEN RETURN out; END IF;
 IF NOT terrace_rank_break_qa.covered(p_week) THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
 IF EXISTS(SELECT FROM terrace_rank_break_qa.rank_basis(p_week) b WHERE b.scored_hits>63 OR b.score>9891)
 THEN RETURN jsonb_build_object('status','score_basis_invalid'); END IF;
 SELECT count(*) INTO total FROM terrace_rank_break_qa.rank_basis(p_week);
 SELECT b.player INTO lead FROM terrace_rank_break_qa.rank_basis(p_week) b WHERE b.place=1 AND NOT b.tied;
 out:=jsonb_build_object('status','test_settled','week_key',p_week,'cutoff',cutoff,
   'total',total,'leader',lead,'thresholds','test_only','awards_enabled',false);
 INSERT INTO terrace_rank_break_qa.weeks VALUES(p_week,cutoff,p_at,out);
 INSERT INTO terrace_rank_break_qa.rows SELECT p_week,b.* FROM terrace_rank_break_qa.rank_basis(p_week) b;
 RETURN out;
END $$;

CREATE FUNCTION terrace_rank_break_qa.read_week(p_week date,p_at timestamptz,p_offset int,p_limit int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE out jsonb; payload jsonb; total int; c record; cutoff timestamptz;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF NOT terrace_rank_break_qa.safe_week(p_week) OR p_at IS NULL OR NOT isfinite(p_at) OR p_offset IS NULL OR p_limit IS NULL OR p_offset<0 OR p_limit NOT BETWEEN 1 AND 100
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 cutoff:=((p_week+7+time '05:00') AT TIME ZONE 'Asia/Taipei');
 IF p_at>=cutoff THEN
  SELECT digest INTO out FROM terrace_rank_break_qa.weeks WHERE week_key=p_week AND frozen_at<=p_at;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','settlement_pending'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(b)-'week_key' ORDER BY b.place,b.player),'[]'::jsonb) INTO payload
   FROM (SELECT * FROM terrace_rank_break_qa.rows WHERE week_key=p_week ORDER BY place,player OFFSET p_offset LIMIT p_limit) b;
 ELSE
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF c.week_key IS DISTINCT FROM p_week OR c.opens IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','unavailable_week'); END IF;
  -- The live reader cannot recreate a past view after that week has been frozen.
  IF EXISTS(SELECT FROM terrace_rank_break_qa.weeks WHERE week_key=p_week) THEN RETURN jsonb_build_object('status','unavailable_week'); END IF;
  IF NOT terrace_rank_break_qa.covered(p_week) THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
  SELECT count(*) INTO total FROM terrace_rank_break_qa.rank_basis(p_week);
  out:=jsonb_build_object('status','test_live','week_key',p_week,'cutoff',cutoff,
    'total',total,'thresholds','test_only','awards_enabled',false);
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.place,b.player),'[]'::jsonb) INTO payload
   FROM (SELECT * FROM terrace_rank_break_qa.rank_basis(p_week) ORDER BY place,player OFFSET p_offset LIMIT p_limit) b;
 END IF;
 RETURN out||jsonb_build_object('offset',p_offset,'limit',p_limit,'rows',payload);
END $$;

CREATE FUNCTION terrace_rank_break_qa.history(p_offset int,p_limit int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE total int; rows jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_offset IS NULL OR p_limit IS NULL OR p_offset<0 OR p_limit NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT count(*) INTO total FROM terrace_rank_break_qa.weeks;
 SELECT coalesce(jsonb_agg(b.digest ORDER BY b.week_key DESC),'[]'::jsonb) INTO rows
 FROM (SELECT week_key,digest FROM terrace_rank_break_qa.weeks ORDER BY week_key DESC OFFSET p_offset LIMIT p_limit) b;
 RETURN jsonb_build_object('status','test_history','total',total,'offset',p_offset,'limit',p_limit,'weeks',rows,'awards_enabled',false);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_rank_break_qa FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA terrace_rank_break_qa TO terrace_rank_break_reader_qa,terrace_rank_break_settler_qa;
GRANT EXECUTE ON FUNCTION terrace_rank_break_qa.read_week(date,timestamptz,int,int),terrace_rank_break_qa.history(int,int)
 TO terrace_rank_break_reader_qa;
GRANT EXECUTE ON FUNCTION terrace_rank_break_qa.close_week(date,timestamptz) TO terrace_rank_break_settler_qa;
CREATE FUNCTION terrace_rank_break_qa.weekly_report_slice(p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s jsonb; score bigint; n int;
BEGIN
 s:=terrace_rank_break_qa.read_week(p_week,p_at,0,10);
 IF s->>'status'='test_live' THEN RETURN jsonb_build_object('status','settlement_pending','awards_enabled',false); END IF;
 IF s->>'status' IS DISTINCT FROM 'test_settled' THEN RETURN s; END IF;
 SELECT max(r.score),count(*) INTO score,n FROM terrace_rank_break_qa.rows r WHERE r.week_key=p_week AND r.place=1;
 RETURN jsonb_build_object('status','test_weekly_report','board','break_damage','week_key',p_week,
 'first_place_state',CASE WHEN n>1 THEN 'tie_needs_rule' WHEN n=1 THEN 'unique_score_leader' ELSE 'vacant' END,
 'top_score',score,'top',s->'rows','thresholds','test_only','awards_enabled',false);
END $$;
REVOKE ALL ON FUNCTION terrace_rank_break_qa.weekly_report_slice(date,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION terrace_rank_break_qa.weekly_report_slice(date,timestamptz) TO terrace_rank_break_reader_qa;

COMMIT;
