BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_tap_qa.team_spirit_basis_at(date,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_LATE_RANK_QA_ONLY'; END IF;
END $guard$;
CREATE TABLE terrace_tap_qa.rank_recovery_weeks (
 week_key date PRIMARY KEY CHECK(terrace_rank_break_qa.safe_week(week_key)),
 armed_at timestamptz NOT NULL CHECK(isfinite(armed_at)),
 CHECK(armed_at<((week_key+time '08:00') AT TIME ZONE 'Asia/Taipei'))
);
CREATE TABLE terrace_tap_qa.rank_recovery_changes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 week_key date REFERENCES terrace_tap_qa.rank_recovery_weeks,
 actor_id uuid,
 source text NOT NULL,
 recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),
 CHECK((week_key IS NULL)<>(actor_id IS NULL))
);
CREATE INDEX rank_recovery_by_week ON terrace_tap_qa.rank_recovery_changes(week_key,recorded_at) WHERE week_key IS NOT NULL;
CREATE INDEX rank_recovery_by_actor ON terrace_tap_qa.rank_recovery_changes(actor_id,recorded_at) WHERE actor_id IS NOT NULL;
ALTER TABLE terrace_tap_qa.rank_recovery_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_tap_qa.rank_recovery_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.rank_recovery_weeks,terrace_tap_qa.rank_recovery_changes FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.rank_recovery_clock() RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT clock_timestamp() $$;

CREATE FUNCTION terrace_tap_qa.arm_rank_recovery(p_week date) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE stamp timestamptz:=terrace_tap_qa.rank_recovery_clock();
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF NOT terrace_rank_break_qa.safe_week(p_week) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_weeks WHERE week_key=p_week) THEN RETURN jsonb_build_object('status','armed'); END IF;
 IF stamp IS NULL OR stamp>=((p_week+time '08:00') AT TIME ZONE 'Asia/Taipei') 
 THEN RETURN jsonb_build_object('status','arming_window_closed'); END IF;
 INSERT INTO terrace_tap_qa.rank_recovery_weeks VALUES(p_week,stamp) ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('status','armed');
END $$;

-- Keep only identifiers and evidence of a change (not private labels or old values).
-- Either side of an UPDATE is captured if the record changes identity.
CREATE FUNCTION terrace_tap_qa.observe_rank_inputs() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE newer jsonb; older jsonb; stamp timestamptz; next_week date; prior_week date; next_actor uuid; prior_actor uuid;
BEGIN
 IF TG_OP<>'DELETE' THEN newer:=to_jsonb(NEW); END IF;
 IF TG_OP<>'INSERT' THEN older:=to_jsonb(OLD); END IF;
 IF newer IS DISTINCT FROM older AND terrace_spirit_qa.isolated() AND current_setting('terrace_chest.qa',true)='disposable' THEN
  stamp:=terrace_tap_qa.rank_recovery_clock();
  IF TG_TABLE_NAME='rank_actor_fixture_profiles' THEN
   next_actor:=(newer->>'actor_id')::uuid; prior_actor:=(older->>'actor_id')::uuid;
   -- Global profile updates need not lock members or see a concurrent join.
   -- At settlement only actors who were actually on this week's roster count.
   IF EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_weeks w
      WHERE ((w.week_key+7+time '05:00') AT TIME ZONE 'Asia/Taipei')<=stamp
      AND NOT EXISTS(SELECT FROM farm_v2_terrace.rank_week_snapshots s WHERE s.week_key=w.week_key)) THEN
    INSERT INTO terrace_tap_qa.rank_recovery_changes(actor_id,source,recorded_at)
     SELECT DISTINCT a,TG_TABLE_NAME,stamp FROM unnest(ARRAY[next_actor,prior_actor]) a WHERE a IS NOT NULL;
   END IF;
  ELSIF TG_TABLE_NAME<>'week_runs' OR TG_OP<>'UPDATE' OR
      (newer->>'team_id',newer->>'week_key',newer->>'sealed') IS DISTINCT FROM (older->>'team_id',older->>'week_key',older->>'sealed') THEN
   next_week:=(newer->>'week_key')::date; prior_week:=(older->>'week_key')::date;
   INSERT INTO terrace_tap_qa.rank_recovery_changes(week_key,source,recorded_at)
   SELECT DISTINCT w.week_key,TG_TABLE_NAME,stamp FROM terrace_tap_qa.rank_recovery_weeks w
     WHERE w.week_key IN(next_week,prior_week) AND ((w.week_key+7+time '05:00') AT TIME ZONE 'Asia/Taipei')<=stamp
     AND NOT EXISTS(SELECT FROM farm_v2_terrace.rank_week_snapshots s WHERE s.week_key=w.week_key);
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DO $observers$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['week_runs','members','hud_team_fixture_profiles','rank_actor_fixture_profiles',
                                    'law_seats','law_seat_day','event_interactions','hit_log'] LOOP
  EXECUTE format('CREATE TRIGGER recovery_rank_input_change AFTER INSERT OR UPDATE OR DELETE ON farm_v2_terrace.%I FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.observe_rank_inputs()',table_name);
 END LOOP;
END $observers$;

CREATE FUNCTION terrace_tap_qa.rank_recovery_state(p_week date,p_cutoff timestamptz) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 IF NOT terrace_tap_qa.spirit_team_week(p_week) OR NOT EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_weeks WHERE week_key=p_week)
 THEN RETURN 'historical_inputs_unavailable'; END IF;
 IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE t.tgname='recovery_rank_input_change' AND t.tgenabled='O' AND n.nspname='farm_v2_terrace'
       AND c.relname IN('week_runs','members','hud_team_fixture_profiles','rank_actor_fixture_profiles','law_seats','law_seat_day','event_interactions','hit_log'))<>8
 THEN RETURN 'historical_inputs_unavailable'; END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_changes z WHERE z.week_key=p_week AND z.recorded_at>=p_cutoff)
 OR EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_changes z JOIN farm_v2_terrace.members m USING(actor_id)
    WHERE z.week_key IS NULL AND z.recorded_at>=p_cutoff AND m.week_key=p_week AND m.joined_at<p_cutoff)
 THEN RETURN 'historical_inputs_changed'; END IF;
 RETURN 'ok';
END $$;

DO $patch$
DECLARE sql text; mark text; patch text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.terrace_rank_settle_at(date,timestamptz)'::regprocedure) INTO sql;
 mark:='DECLARE cutoff timestamptz; basis jsonb;';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'LATE_RANK_DECLARATION_ANCHOR'; END IF;
 sql:=replace(sql,mark,mark||' recovery_state text; watch_this_week boolean;');
 mark:=$p$   IF p_at<>cutoff THEN RETURN jsonb_build_object('status','historical_inputs_unavailable'); END IF;$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'LATE_RANK_POLICY_ANCHOR'; END IF;
 patch:=$p$   watch_this_week:=terrace_tap_qa.spirit_team_week(p_week)
     AND EXISTS(SELECT FROM terrace_tap_qa.rank_recovery_weeks WHERE week_key=p_week);
   IF p_at<>cutoff OR watch_this_week THEN
    IF terrace_tap_qa.rank_recovery_clock()<cutoff THEN RETURN jsonb_build_object('status','not_due'); END IF;
    recovery_state:=terrace_tap_qa.rank_recovery_state(p_week,cutoff);
    IF recovery_state<>'ok' THEN RETURN jsonb_build_object('status',recovery_state); END IF;
   END IF;$p$;
 sql:=replace(sql,mark,patch);
 mark:='   INSERT INTO farm_v2_terrace.rank_week_snapshots VALUES(p_week,cutoff,basis);';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'LATE_RANK_RECHECK_ANCHOR'; END IF;
 patch:=$p$   -- Recheck after materializing the basis: a writer who committed during
   -- reads must not leak a post-cutoff nickname or membership into this freeze.
   IF watch_this_week THEN
    recovery_state:=terrace_tap_qa.rank_recovery_state(p_week,cutoff);
    IF recovery_state<>'ok' THEN RETURN jsonb_build_object('status',recovery_state); END IF;
   END IF;
$p$||mark;
 EXECUTE replace(sql,mark,patch);
END $patch$;
REVOKE ALL ON FUNCTION terrace_tap_qa.rank_recovery_clock(),terrace_tap_qa.arm_rank_recovery(date),
 terrace_tap_qa.observe_rank_inputs(),terrace_tap_qa.rank_recovery_state(date,timestamptz)
 FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
