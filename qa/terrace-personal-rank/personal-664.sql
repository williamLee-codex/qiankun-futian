-- Farm V2 personal leaderboard candidate. Loopback disposable PostgreSQL only.
BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_spirit_qa.layout_664_week') IS NULL
 OR to_regclass('terrace_tap_qa.buzhou_receipt') IS NULL
 OR to_regprocedure('terrace_tap_qa.power_from_authoritative(uuid)') IS NULL THEN
  RAISE EXCEPTION 'TERRACE_PERSONAL_664_QA_ONLY';
 END IF;
END $guard$;
CREATE SCHEMA terrace_personal_v2_qa;
REVOKE ALL ON SCHEMA terrace_personal_v2_qa FROM PUBLIC,anon,authenticated;
CREATE TABLE terrace_personal_v2_qa.weeks (
 week_key date PRIMARY KEY,cutoff timestamptz NOT NULL,frozen_at timestamptz NOT NULL,digest jsonb NOT NULL
);
CREATE TABLE terrace_personal_v2_qa.team_totals (
 week_key date NOT NULL REFERENCES terrace_personal_v2_qa.weeks,
 board text NOT NULL CHECK(board IN ('marks','breaks')),player_id uuid NOT NULL,team_id uuid NOT NULL,
 score bigint NOT NULL CHECK(score>0),attained_at timestamptz NOT NULL,scored_hits int,
 PRIMARY KEY(week_key,board,player_id,team_id),
 FOREIGN KEY(team_id,week_key,player_id) REFERENCES farm_v2_terrace.members,
 CHECK((board='marks' AND scored_hits IS NULL) OR (board='breaks' AND scored_hits BETWEEN 1 AND 21 AND score<=3297))
);
CREATE TABLE terrace_personal_v2_qa.ranks (
 week_key date NOT NULL,board text NOT NULL,player_id uuid NOT NULL,team_id uuid NOT NULL,
 score bigint NOT NULL CHECK(score>0),attained_at timestamptz NOT NULL,scored_hits int,
 place int NOT NULL CHECK(place>=1),exact_tie boolean NOT NULL,
 PRIMARY KEY(week_key,board,player_id),
 FOREIGN KEY(week_key,board,player_id,team_id) REFERENCES terrace_personal_v2_qa.team_totals
);
CREATE INDEX personal_664_page ON terrace_personal_v2_qa.ranks(week_key,board,place,player_id);
ALTER TABLE terrace_personal_v2_qa.weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_personal_v2_qa.team_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_personal_v2_qa.ranks ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION terrace_personal_v2_qa.no_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'PERSONAL_664_SNAPSHOT_IMMUTABLE'; END $$;
CREATE TRIGGER personal_weeks_frozen BEFORE UPDATE OR DELETE ON terrace_personal_v2_qa.weeks FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.no_mutation();
CREATE TRIGGER personal_teams_frozen BEFORE UPDATE OR DELETE ON terrace_personal_v2_qa.team_totals FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.no_mutation();
CREATE TRIGGER personal_ranks_frozen BEFORE UPDATE OR DELETE ON terrace_personal_v2_qa.ranks FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.no_mutation();

-- Same lock namespace/order as native terrace hit receipts: team then shared week;
-- the snapshot takes only the exclusive week lock (never a team row).
CREATE FUNCTION terrace_personal_v2_qa.open_write(p_week date) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace_break/week/'||((p_week-date '2000-01-01')::text),0));
 IF EXISTS(SELECT FROM terrace_personal_v2_qa.weeks WHERE week_key=p_week) THEN RAISE EXCEPTION 'PERSONAL_664_WEEK_FROZEN'; END IF;
END $$;
CREATE FUNCTION terrace_personal_v2_qa.write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN
  IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(OLD.team_id,OLD.week_key)) THEN
   RAISE EXCEPTION 'PERSONAL_664_SCORE_IMMUTABLE';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key)) THEN
   RAISE EXCEPTION 'PERSONAL_664_SCORE_IMMUTABLE';
  END IF;
 END IF;
 IF TG_TABLE_NAME='layout_664_week' OR EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key)) THEN
  PERFORM terrace_personal_v2_qa.open_write(NEW.week_key);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER personal_664_team_guard BEFORE INSERT ON terrace_spirit_qa.layout_664_week FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.write_guard();
CREATE TRIGGER personal_664_hit_guard BEFORE INSERT ON terrace_spirit_qa.hit FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.write_guard();
CREATE TRIGGER personal_664_stone_guard BEFORE INSERT OR UPDATE OR DELETE ON terrace_tap_qa.buzhou_receipt FOR EACH ROW EXECUTE FUNCTION terrace_personal_v2_qa.write_guard();

-- Keep the old route locked out of 664. Derive an internal stone-only consumer from
-- the pinned native seat-hit function, so both phases share actual daily quota and marks.
DO $stone$
DECLARE body text; a text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.hit_at(uuid,uuid,uuid,integer,integer,timestamp with time zone)'::regprocedure) INTO body;
 a:='CREATE OR REPLACE FUNCTION farm_v2_terrace.hit_at(';
 IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'PERSONAL_664_STONE_DECL'; END IF;
 body:=replace(body,a,'CREATE FUNCTION terrace_personal_v2_qa.consume_stone_seat(');
 a:=$from$IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,week_id)) THEN
  RETURN jsonb_build_object('status','requires_spirit_664');
 END IF;$from$;
 IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'PERSONAL_664_STONE_GATE'; END IF;
 body:=replace(body,a,$to$
 IF p_layer<>13 OR p_slot<>1 OR run.layer<>13 OR NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,week_id)) THEN
  RETURN jsonb_build_object('status','not_buzhou_664');
 END IF;
 $to$);
 EXECUTE body;
 SELECT pg_get_functiondef('terrace_tap_qa.perform_buzhou(uuid,date,uuid,uuid,timestamp with time zone)'::regprocedure) INTO body;
 a:='visible jsonb; result jsonb;';
 IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'PERSONAL_664_STONE_LOCAL'; END IF;
 body:=replace(body,a,a||' power jsonb; effective_base int:=0;');
 a:='applied:=farm_v2_terrace.hit_at(p_team,p_actor,p_request,13,1,p_at);';
 IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'PERSONAL_664_STONE_ROUTE'; END IF;
 body:=replace(body,a,$to$
 IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,p_week)) THEN
  PERFORM terrace_personal_v2_qa.open_write(p_week);
  power:=terrace_tap_qa.power_from_authoritative(p_actor);
  IF power->>'status' IS DISTINCT FROM 'ok' THEN RETURN power; END IF;
  applied:=terrace_personal_v2_qa.consume_stone_seat(p_team,p_actor,p_request,13,1,p_at);
  IF applied->>'status'='ok' THEN
   effective_base:=terrace_tap_qa.power_roll((power->>'extra')::numeric,random()::numeric);
  END IF;
 ELSE
  applied:=farm_v2_terrace.hit_at(p_team,p_actor,p_request,13,1,p_at);
 END IF;
 $to$);
 a:=$from$'team_points',0,'personal_points',0$from$;
 IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'PERSONAL_664_STONE_RECEIPT'; END IF;
 EXECUTE replace(body,a,$to$'team_points',0,'personal_points',effective_base$to$);
END $stone$;

CREATE FUNCTION terrace_personal_v2_qa.break_events(p_week date,p_cutoff timestamptz)
RETURNS TABLE(team_id uuid,player_id uuid,day_key date,occurred_at timestamptz,points int)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT h.team_id,h.actor_id,h.day_key,h.occurred_at,(h.receipt->>'personal_points')::int
 FROM terrace_spirit_qa.hit h JOIN terrace_spirit_qa.layout_664_week n USING (week_key,team_id)
 JOIN terrace_tap_qa.receipt r USING(team_id,actor_id,request_id)
 WHERE h.week_key=p_week AND h.occurred_at<p_cutoff AND h.source='mark' AND r.kind='mark'
  AND r.week_key=h.week_key AND r.receipt->>'personal_points'=h.receipt->>'personal_points'
  AND (h.receipt->>'personal_points')::int BETWEEN 1 AND 157
 UNION ALL
 SELECT h.team_id,h.actor_id,h.day_key,h.occurred_at,(r.receipt->>'personal_points')::int
 FROM farm_v2_terrace.hit_log h JOIN terrace_spirit_qa.layout_664_week n USING(week_key,team_id)
 JOIN terrace_tap_qa.buzhou_receipt r USING(team_id,actor_id,request_id)
 WHERE h.week_key=p_week AND h.occurred_at<p_cutoff AND h.layer=13 AND h.slot=1 AND h.kind='mark'
  AND r.week_key=h.week_key AND r.receipt->>'status'='ok'
  AND r.receipt->>'team_points'='0' AND (r.receipt->>'personal_points')::int BETWEEN 30 AND 157
$$;

CREATE FUNCTION terrace_personal_v2_qa.close_week(p_week date,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cut timestamptz; out jsonb; a int; b int;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RETURN jsonb_build_object('status','isolation_required');
 END IF;
 IF NOT terrace_rank_break_qa.safe_week(p_week) OR p_at IS NULL OR NOT isfinite(p_at) THEN
  RETURN jsonb_build_object('status','invalid_input');
 END IF;
 cut:=((p_week+7+time '05:00') AT TIME ZONE 'Asia/Taipei');
 IF p_at<cut THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_break/week/'||((p_week-date '2000-01-01')::text),0));
 SELECT digest INTO out FROM terrace_personal_v2_qa.weeks WHERE week_key=p_week;
 IF FOUND THEN RETURN out; END IF;
 -- Whole-week scope only: fail closed on missing / mixed-legacy coverage.
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.week_runs r LEFT JOIN terrace_spirit_qa.layout_664_week n USING(team_id,week_key)
   WHERE r.week_key=p_week AND (r.sealed OR n.team_id IS NOT NULL)
    AND (n.team_id IS NULL OR NOT r.sealed OR NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge x WHERE (x.team_id,x.week_key)=(r.team_id,r.week_key))))
 THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
 IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week n LEFT JOIN farm_v2_terrace.law_clock c USING(team_id,week_key)
           WHERE n.week_key=p_week AND c.through_day IS DISTINCT FROM p_week+7)
 THEN RETURN jsonb_build_object('status','marks_not_closed'); END IF;
 -- Do not silently rank a week with an unlinked native receipt or incomplete score history.
 IF (SELECT count(*) FROM terrace_personal_v2_qa.break_events(p_week,cut))
 IS DISTINCT FROM (
    (SELECT count(*) FROM terrace_spirit_qa.hit h JOIN terrace_spirit_qa.layout_664_week n USING(week_key,team_id)
      WHERE h.week_key=p_week AND h.source='mark' AND h.occurred_at<cut AND h.receipt->>'status'='ok')
   +(SELECT count(*) FROM farm_v2_terrace.hit_log h JOIN terrace_spirit_qa.layout_664_week n USING(week_key,team_id)
      WHERE h.week_key=p_week AND h.layer=13 AND h.kind='mark' AND h.occurred_at<cut))
 OR EXISTS(SELECT FROM terrace_personal_v2_qa.break_events(p_week,cut) e
     WHERE e.day_key<p_week OR e.day_key>=p_week+7 OR e.occurred_at<((p_week+time '08:00') AT TIME ZONE 'Asia/Taipei'))
 OR EXISTS(SELECT FROM terrace_personal_v2_qa.break_events(p_week,cut) e
      GROUP BY team_id,player_id,day_key HAVING count(*)>3)
 THEN RETURN jsonb_build_object('status','incomplete_or_invalid_break_sources'); END IF;

 SELECT count(DISTINCT beneficiary) INTO a FROM farm_v2_terrace.law_mark_close m JOIN terrace_spirit_qa.layout_664_week n USING(week_key,team_id)
 WHERE m.week_key=p_week AND m.settled_at<=cut AND m.attained_at<cut AND m.beneficiary IS NOT NULL;
 SELECT count(DISTINCT player_id) INTO b FROM terrace_personal_v2_qa.break_events(p_week,cut);
 out:=jsonb_build_object('status','test_settled','week_key',p_week,'cutoff',cut,'marks_players',a,'breaks_players',b,'awards_enabled',false);
 INSERT INTO terrace_personal_v2_qa.weeks VALUES(p_week,cut,p_at,out);
 INSERT INTO terrace_personal_v2_qa.team_totals
 SELECT p_week,'marks',m.beneficiary,m.team_id,sum(m.marks),max(m.attained_at),NULL::int
 FROM farm_v2_terrace.law_mark_close m JOIN terrace_spirit_qa.layout_664_week n USING(week_key,team_id)
 WHERE m.week_key=p_week AND m.settled_at<=cut AND m.attained_at<cut AND m.beneficiary IS NOT NULL
 GROUP BY m.beneficiary,m.team_id
 UNION ALL
 SELECT p_week,'breaks',e.player_id,e.team_id,sum(e.points),max(e.occurred_at),count(*)::int
 FROM terrace_personal_v2_qa.break_events(p_week,cut) e GROUP BY e.player_id,e.team_id;

 INSERT INTO terrace_personal_v2_qa.ranks
 WITH picked AS (
  SELECT DISTINCT ON(board,player_id) z.* FROM terrace_personal_v2_qa.team_totals z WHERE z.week_key=p_week
  ORDER BY board,player_id,score DESC,attained_at,team_id
 )
 SELECT week_key,board,player_id,team_id,score,attained_at,scored_hits,
  rank() OVER(PARTITION BY board ORDER BY score DESC,attained_at)::int,
  count(*) OVER(PARTITION BY board,score,attained_at)>1
 FROM picked;
 RETURN out;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_personal_v2_qa FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_personal_v2_qa FROM PUBLIC,anon,authenticated;
COMMIT;
