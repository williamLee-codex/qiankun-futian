-- Closed, loopback-only candidate. Existing auto hit/event engines remain authoritative.
BEGIN;
DO $guard$
BEGIN
  IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
  OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR to_regprocedure('farm_v2_terrace.auto_hit_run_at(uuid,uuid,date,jsonb,timestamptz)') IS NULL
  OR to_regprocedure('farm_v2_terrace.auto_events_run_at(uuid,uuid,date,text[],timestamptz)') IS NULL
  OR NOT farm_v2_terrace.tian_gong_isolated()
  THEN RAISE EXCEPTION 'TERRACE_AUTO_DAILY_SYNTHETIC_ONLY'; END IF;
END $guard$;

CREATE TABLE farm_v2_terrace.auto_daily_runs (
  team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, day_key date NOT NULL,
  ordered_hits jsonb NOT NULL CHECK (jsonb_typeof(ordered_hits)='array'),
  ordered_interactions text[] NOT NULL CHECK (cardinality(ordered_interactions)=3),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt)='object'),
  ran_at timestamptz NOT NULL CHECK(isfinite(ran_at)),
  PRIMARY KEY(team_id,week_key,actor_id,day_key),
  FOREIGN KEY(team_id,week_key,actor_id,day_key) REFERENCES farm_v2_terrace.auto_hit_runs,
  FOREIGN KEY(team_id,week_key,actor_id,day_key) REFERENCES farm_v2_terrace.auto_event_runs
);
ALTER TABLE farm_v2_terrace.auto_daily_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_daily_runs FROM PUBLIC,anon,authenticated;

-- A worker supplies the ordered plan. The injected clock is isolated for boundary testing.
CREATE FUNCTION farm_v2_terrace.auto_daily_run_at(
  p_team uuid,p_actor uuid,p_day date,p_hits jsonb,p_interactions text[],p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; prior farm_v2_terrace.auto_daily_runs%ROWTYPE; owner_id uuid;
  lock_status text; failed_status text; hit jsonb; interaction jsonb; summary jsonb;
BEGIN
  IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
  IF p_team IS NULL OR p_actor IS NULL OR p_day IS NULL OR NOT isfinite(p_day)
     OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
  IF c.day_key<>p_day THEN RETURN jsonb_build_object('status','stale_day'); END IF;

  IF jsonb_typeof(p_hits) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
  IF jsonb_array_length(p_hits) NOT BETWEEN 1 AND 6 OR p_interactions IS NULL
     OR array_ndims(p_interactions) IS DISTINCT FROM 1 OR array_lower(p_interactions,1) IS DISTINCT FROM 1
     OR cardinality(p_interactions)<>3
     OR EXISTS (SELECT 1 FROM unnest(p_interactions) id WHERE farm_v2_terrace.event_allowed_ambient(id) IS DISTINCT FROM true)
  THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;

  -- Same order as native event locking: team, member, actor/day, then display.
  lock_status:=farm_v2_terrace.event_lock_at(p_team,p_actor,c.week_key,c.day_key,p_at);
  IF lock_status IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status',coalesce(lock_status,'unavailable')); END IF;
  SELECT * INTO prior FROM farm_v2_terrace.auto_daily_runs
    WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor AND day_key=c.day_key;
  IF FOUND THEN
    IF prior.ordered_hits IS DISTINCT FROM p_hits OR prior.ordered_interactions IS DISTINCT FROM p_interactions
    THEN RETURN jsonb_build_object('status','plan_conflict'); END IF;
    RETURN prior.receipt;
  END IF;
  PERFORM 1 FROM farm_v2_terrace.auto_hit_entitlement WHERE actor_id=p_actor AND granted_at<=p_at FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
  PERFORM 1 FROM farm_v2_terrace.auto_hit_opt_in WHERE team_id=p_team AND actor_id=p_actor AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
  IF EXISTS (SELECT 1 FROM farm_v2_terrace.auto_hit_runs WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor AND day_key=c.day_key)
  OR EXISTS (SELECT 1 FROM farm_v2_terrace.auto_event_runs WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor AND day_key=c.day_key)
  THEN RETURN jsonb_build_object('status','prior_separate_run'); END IF;

  -- Clearing any layer can credit several participants. Lock their display
  -- ledgers in the same actor order as the native fruit trigger.
  FOR owner_id IN SELECT actor_id FROM farm_v2_terrace.members
    WHERE team_id=p_team AND week_key=c.week_key AND active AND joined_at<=p_at ORDER BY actor_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||owner_id::text,0));
  END LOOP;

  -- A rejected batch gives back every successful action, receipt and charge of this run.
  BEGIN
    hit:=farm_v2_terrace.auto_hit_run_at(p_team,p_actor,c.day_key,p_hits,p_at);
    IF hit->>'status' IS DISTINCT FROM 'ok' THEN
      failed_status:=CASE WHEN hit->>'status'='invalid_plan' THEN 'invalid_plan' ELSE 'plan_unavailable' END;
      RAISE SQLSTATE 'P73A1' USING MESSAGE='TERRACE_AUTO_DAILY_REJECT';
    END IF;
    IF hit->>'applied' IS DISTINCT FROM hit->>'attempts'
       OR coalesce((hit->'hits'->-1->>'remaining')::int,(hit->>'initial_remaining')::int,-1)<>0
    THEN
      failed_status:='plan_unavailable';
      RAISE SQLSTATE 'P73A1' USING MESSAGE='TERRACE_AUTO_DAILY_REJECT';
    END IF;
    interaction:=farm_v2_terrace.auto_events_run_at(p_team,p_actor,c.day_key,p_interactions,p_at);
    IF interaction->>'status' IS DISTINCT FROM 'ok'
       OR interaction->>'applied' IS DISTINCT FROM interaction->>'initial_remaining'
    THEN
      failed_status:='interaction_unavailable';
      RAISE SQLSTATE 'P73A1' USING MESSAGE='TERRACE_AUTO_DAILY_REJECT';
    END IF;
    summary:=jsonb_build_object('status','ok','team_id',p_team,'week_key',c.week_key,'day_key',c.day_key,
       'hit_count',(hit->>'applied')::int,'interaction_count',(interaction->>'applied')::int);
    INSERT INTO farm_v2_terrace.auto_daily_runs VALUES(p_team,c.week_key,p_actor,c.day_key,p_hits,p_interactions,summary,p_at);
    RETURN summary;
  EXCEPTION WHEN SQLSTATE 'P73A1' THEN
    RETURN jsonb_build_object('status',failed_status);
  END;
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.auto_daily_run_at(uuid,uuid,date,jsonb,text[],timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;

