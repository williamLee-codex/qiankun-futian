-- Isolated job-callable scheduler for the expanded terrace only. No cron or hosted installer.
BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_personal_v2_qa.weeks') IS NULL
 OR to_regclass('farm_v2_terrace.auto_daily_runs') IS NULL
 OR to_regprocedure('farm_v2_terrace.auto_daily_run_at(uuid,uuid,date,jsonb,text[],timestamp with time zone)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_auto_picker_qa'
      AND NOT(rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_664_AUTO_QA_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_auto_664_qa;
REVOKE ALL ON SCHEMA terrace_auto_664_qa FROM PUBLIC,anon,authenticated;
CREATE TABLE terrace_auto_664_qa.runs (
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,day_key date NOT NULL,
 ordered_interactions text[] NOT NULL CHECK(cardinality(ordered_interactions)=3),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),ran_at timestamptz NOT NULL CHECK(isfinite(ran_at)),
 PRIMARY KEY(team_id,week_key,actor_id,day_key),
 FOREIGN KEY(team_id,week_key) REFERENCES terrace_spirit_qa.layout_664_week,
 FOREIGN KEY(team_id,week_key,actor_id,day_key) REFERENCES farm_v2_terrace.auto_event_runs
);
ALTER TABLE terrace_auto_664_qa.runs ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION terrace_auto_664_qa.no_change() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'TERRACE_664_AUTO_RUN_IMMUTABLE'; END $$;
CREATE TRIGGER qa_664_auto_run_frozen BEFORE UPDATE OR DELETE ON terrace_auto_664_qa.runs
 FOR EACH ROW EXECUTE FUNCTION terrace_auto_664_qa.no_change();

CREATE FUNCTION terrace_auto_664_qa.candidates_at(
 p_day date,p_at timestamptz,p_limit integer,p_after_team uuid,p_after_actor uuid
) RETURNS TABLE(team_id uuid,actor_id uuid,week_key date,day_key date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c record;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR p_at IS NULL OR NOT isfinite(p_at) OR p_day IS NULL OR NOT isfinite(p_day)
 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
 OR (p_after_team IS NULL)<>(p_after_actor IS NULL) THEN RETURN; END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true OR c.day_key IS DISTINCT FROM p_day THEN RETURN; END IF;
 RETURN QUERY SELECT m.team_id,m.actor_id,m.week_key,c.day_key
 FROM farm_v2_terrace.members m JOIN terrace_spirit_qa.layout_664_week n USING(team_id,week_key)
 JOIN farm_v2_terrace.week_runs w USING(team_id,week_key)
 JOIN terrace_tap_qa.progress_bridge b USING(team_id,week_key)
 JOIN terrace_tap_qa.ordinary_seat_mode o USING(team_id,week_key)
 JOIN farm_v2_terrace.auto_hit_entitlement e ON e.actor_id=m.actor_id AND e.granted_at<=p_at
 JOIN farm_v2_terrace.auto_hit_opt_in i ON (i.team_id,i.actor_id)=(m.team_id,m.actor_id) AND i.enabled
 WHERE m.week_key=c.week_key AND m.active AND m.joined_at<=p_at AND w.sealed
 AND (p_after_team IS NULL OR (m.team_id,m.actor_id)>(p_after_team,p_after_actor))
 AND NOT EXISTS(SELECT FROM terrace_auto_664_qa.runs d WHERE (d.team_id,d.week_key,d.actor_id,d.day_key)=(m.team_id,m.week_key,m.actor_id,c.day_key))
 AND NOT EXISTS(SELECT FROM farm_v2_terrace.auto_event_runs d WHERE (d.team_id,d.week_key,d.actor_id,d.day_key)=(m.team_id,m.week_key,m.actor_id,c.day_key))
 AND NOT EXISTS(SELECT FROM farm_v2_terrace.auto_hit_runs d WHERE (d.team_id,d.week_key,d.actor_id,d.day_key)=(m.team_id,m.week_key,m.actor_id,c.day_key))
 ORDER BY m.team_id,m.actor_id LIMIT p_limit;
END $$;

CREATE FUNCTION terrace_auto_664_qa.run_at(p_team uuid,p_actor uuid,p_day date,p_interactions text[],p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; saved terrace_auto_664_qa.runs%rowtype; gate text; failure text;
 h jsonb; snap jsonb; events jsonb; out jsonb; hits jsonb:='[]'; layer_now int; remaining int; next_left int;
 start_left int; i int; member_id uuid;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RETURN jsonb_build_object('status','isolation_required');
 END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_day IS NULL OR NOT isfinite(p_day) OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF c.day_key IS DISTINCT FROM p_day THEN RETURN jsonb_build_object('status','stale_day'); END IF;
 IF array_ndims(p_interactions) IS DISTINCT FROM 1 OR array_lower(p_interactions,1) IS DISTINCT FROM 1
 OR cardinality(p_interactions) IS DISTINCT FROM 3
 OR EXISTS(SELECT FROM unnest(p_interactions) x WHERE farm_v2_terrace.event_allowed_ambient(x) IS DISTINCT FROM true)
 THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;

 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,c.week_key))
 THEN RETURN jsonb_build_object('status','not_664'); END IF;
 gate:=farm_v2_terrace.event_lock_at(p_team,p_actor,c.week_key,c.day_key,p_at);
 IF gate IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status',coalesce(gate,'unavailable')); END IF;
 SELECT * INTO saved FROM terrace_auto_664_qa.runs WHERE (team_id,week_key,actor_id,day_key)=(p_team,c.week_key,p_actor,c.day_key);
 IF FOUND THEN
  IF saved.ordered_interactions IS DISTINCT FROM p_interactions THEN RETURN jsonb_build_object('status','plan_conflict'); END IF;
  RETURN saved.receipt;
 END IF;
 PERFORM FROM farm_v2_terrace.auto_hit_entitlement WHERE actor_id=p_actor AND granted_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hit_opt_in WHERE team_id=p_team AND actor_id=p_actor AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(p_team,c.week_key))
 OR NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_mode WHERE (team_id,week_key)=(p_team,c.week_key))
 THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.auto_hit_runs WHERE (team_id,week_key,actor_id,day_key)=(p_team,c.week_key,p_actor,c.day_key))
 OR EXISTS(SELECT FROM farm_v2_terrace.auto_event_runs WHERE (team_id,week_key,actor_id,day_key)=(p_team,c.week_key,p_actor,c.day_key))
 THEN RETURN jsonb_build_object('status','prior_separate_run'); END IF;
 FOR member_id IN SELECT actor_id FROM farm_v2_terrace.members
 WHERE team_id=p_team AND week_key=c.week_key AND active AND joined_at<=p_at ORDER BY actor_id
 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||member_id::text,0));
 END LOOP;

 BEGIN
  snap:=farm_v2_terrace.snapshot_at(p_team,p_actor,p_at);
  IF snap->>'status' IS DISTINCT FROM 'ok' THEN RETURN snap; END IF;
  start_left:=(snap->>'stamp_remaining')::int;
  IF start_left IS NULL OR start_left NOT BETWEEN 0 AND 3 THEN RETURN jsonb_build_object('status','quota_unavailable'); END IF;
  remaining:=start_left;
  FOR i IN 1..start_left LOOP
   -- Read current phase after each committed-in-transaction tap. Do not guess a target
   -- from the previous snapshot. The authoritative auto hit selects under the same locks.
   SELECT layer INTO STRICT layer_now FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(p_team,c.week_key);
   IF layer_now=13 THEN
    h:=terrace_tap_qa.perform_buzhou(p_team,c.week_key,p_actor,gen_random_uuid(),p_at);
   ELSE
    h:=terrace_tap_qa.perform_authoritative_power(p_team,c.week_key,p_actor,gen_random_uuid(),layer_now,NULL,'auto',p_at);
   END IF;
   next_left:=(h->>'stamp_remaining')::int;
   IF h->>'status' IS DISTINCT FROM 'ok' OR h->>'kind' IS DISTINCT FROM 'mark' OR next_left IS DISTINCT FROM remaining-1 THEN
    failure:=coalesce(h->>'status','hit_unavailable');
    IF failure='ok' THEN failure:='quota_mismatch'; END IF;
    RAISE SQLSTATE 'P731A' USING MESSAGE='TERRACE_664_AUTO_BATCH_REJECTED';
   END IF;
   hits:=hits||jsonb_build_array(h);
   remaining:=next_left;
  END LOOP;
  events:=farm_v2_terrace.auto_events_run_at(p_team,p_actor,c.day_key,p_interactions,p_at);
  IF events->>'status' IS DISTINCT FROM 'ok' OR events->>'initial_remaining' IS DISTINCT FROM events->>'applied' THEN
   failure:='interaction_unavailable';
   RAISE SQLSTATE 'P731A' USING MESSAGE='TERRACE_664_AUTO_BATCH_REJECTED';
  END IF;
  out:=jsonb_build_object('status','ok','week_key',c.week_key,'day_key',c.day_key,'hit_count',start_left,
       'hits',hits,'interaction_count',(events->>'applied')::int);
  INSERT INTO terrace_auto_664_qa.runs VALUES(p_team,c.week_key,p_actor,c.day_key,p_interactions,out,p_at);
  RETURN out;
 EXCEPTION WHEN SQLSTATE 'P731A' THEN
  RETURN jsonb_build_object('status',failure);
 END;
END $$;

-- The legacy worker must never run its caller-selected plan on a 664 board,
-- even in phase 13 when the stone route itself is otherwise valid.
DO $legacy$
DECLARE body text; anchor text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.auto_hit_run_at(uuid,uuid,date,jsonb,timestamp with time zone)'::regprocedure) INTO body;
 anchor:=$a$IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;$a$;
 IF cardinality(string_to_array(body,anchor)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'TERRACE_664_AUTO_LEGACY_ROUTE_ANCHOR'; END IF;
 EXECUTE replace(body,anchor,anchor||$h$
 IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,c.week_key)) THEN
  RETURN jsonb_build_object('status','use_664_scheduler');
 END IF;
 $h$);
 SELECT pg_get_functiondef('farm_v2_terrace.auto_daily_candidates_at(date,timestamp with time zone,integer,uuid,uuid)'::regprocedure) INTO body;
 anchor:=$a$WHERE m.week_key=c.week_key AND m.active AND m.joined_at<=p_at$a$;
 IF cardinality(string_to_array(body,anchor)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'TERRACE_664_AUTO_LEGACY_SELECTOR_ANCHOR'; END IF;
 EXECUTE replace(body,anchor,anchor||$h$
    AND NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week n WHERE (n.team_id,n.week_key)=(m.team_id,m.week_key))
 $h$);
END $legacy$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_auto_664_qa FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_auto_664_qa FROM PUBLIC,anon,authenticated,terrace_auto_picker_qa;
GRANT USAGE ON SCHEMA terrace_auto_664_qa TO terrace_auto_picker_qa;
GRANT EXECUTE ON FUNCTION terrace_auto_664_qa.candidates_at(date,timestamptz,integer,uuid,uuid),
 terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamptz) TO terrace_auto_picker_qa;
COMMIT;
