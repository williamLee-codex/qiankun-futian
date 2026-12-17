-- Private synthetic PG17 event foundation. No event subtype, recipient mapping, payout, live cron, or public API.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.members') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hit_entitlement') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hit_opt_in') IS NULL
 OR to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.treasure_snapshot_at(uuid,timestamp with time zone)') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_EVENT_SYNTHETIC_ONLY'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.event_allowed_ambient(p_ambient text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT p_ambient IN ('ambient-01','ambient-02','ambient-03','ambient-04','ambient-05','ambient-06');
$$;

CREATE TABLE farm_v2_terrace.event_interactions (
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, day_key date NOT NULL,
 request_id uuid NOT NULL, ambient_id text NOT NULL CHECK(farm_v2_terrace.event_allowed_ambient(ambient_id)),
 source text NOT NULL CHECK(source IN ('manual','auto')),
 tier text NOT NULL CHECK(tier IN ('none','initial','resonance','manifest','descent')),
 wheel_applied boolean NOT NULL,
 occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(team_id,actor_id,request_id),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX terrace_event_actor_day ON farm_v2_terrace.event_interactions(actor_id,week_key,day_key,team_id);

CREATE TABLE farm_v2_terrace.auto_event_runs (
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, day_key date NOT NULL,
 ordered_plan text[] NOT NULL CHECK(cardinality(ordered_plan) BETWEEN 1 AND 3),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 ran_at timestamptz NOT NULL CHECK(isfinite(ran_at)),
 PRIMARY KEY(team_id,week_key,actor_id,day_key),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
ALTER TABLE farm_v2_terrace.event_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_event_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.event_interactions,farm_v2_terrace.auto_event_runs FROM PUBLIC,anon,authenticated;

-- Pure exact ticket mapper, deliberately not an external API argument.
CREATE FUNCTION farm_v2_terrace.event_tier_for_ticket(p_ticket integer,p_wheel boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_ticket NOT BETWEEN 0 AND 99 THEN RAISE EXCEPTION 'INVALID_TERRACE_EVENT_TICKET'; END IF;
 RETURN CASE
  WHEN p_ticket<(CASE WHEN p_wheel THEN 65 ELSE 70 END) THEN 'none'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 83 ELSE 86 END) THEN 'initial'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 92 ELSE 94 END) THEN 'resonance'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 97 ELSE 98 END) THEN 'manifest'
  ELSE 'descent' END;
END $$;

CREATE FUNCTION farm_v2_terrace.event_isolation_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(current_setting('farm_v2.terrace_isolated',true)='synthetic-proof-only'
 AND current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet,false);
$$;

CREATE FUNCTION farm_v2_terrace.event_snapshot_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; per_team int; all_teams int;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=c.week_key AND sealed)
   THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND actor_id=p_actor AND week_key=c.week_key AND active AND joined_at<=p_at)
   THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT count(*) FILTER (WHERE team_id=p_team),count(*) INTO per_team,all_teams
 FROM farm_v2_terrace.event_interactions WHERE actor_id=p_actor AND week_key=c.week_key AND day_key=c.day_key;
 RETURN jsonb_build_object('status','ok','remaining',greatest(0,least(3-per_team,9-all_teams)),
 'daily_limit',3,'day_key',c.day_key,'week_key',c.week_key);
END $$;

-- Team and membership locks use the same order as hit_at; actor/day advisory lock
-- also protects the aggregate when the actor interacts in two teams concurrently.
CREATE FUNCTION farm_v2_terrace.event_lock_at(p_team uuid,p_actor uuid,p_week date,p_day date,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN 'isolation_required'; END IF;
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN 'no_active_layout'; END IF;
 PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_member'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/event/'||p_actor::text||'/'||(p_day-date '2000-01-01')::text,0));
 RETURN 'ok';
END $$;

CREATE FUNCTION farm_v2_terrace.event_apply_at(p_team uuid,p_actor uuid,p_request uuid,p_ambient text,p_source text,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; gate text; previous farm_v2_terrace.event_interactions%ROWTYPE;
 per_team int; all_teams int; snapshot jsonb; wheel_state jsonb; wheel boolean; tier text; answer jsonb;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR
 (farm_v2_terrace.event_allowed_ambient(p_ambient) IS DISTINCT FROM true) OR p_source IS NULL OR p_source NOT IN('manual','auto')
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 gate:=farm_v2_terrace.event_lock_at(p_team,p_actor,c.week_key,c.day_key,p_at);
 IF gate<>'ok' THEN RETURN jsonb_build_object('status',gate); END IF;
 SELECT * INTO previous FROM farm_v2_terrace.event_interactions
  WHERE team_id=p_team AND actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF previous.ambient_id=p_ambient AND previous.source=p_source THEN RETURN previous.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 SELECT count(*) FILTER (WHERE team_id=p_team),count(*) INTO per_team,all_teams
 FROM farm_v2_terrace.event_interactions WHERE actor_id=p_actor AND week_key=c.week_key AND day_key=c.day_key;
 IF per_team>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 IF all_teams>=9 THEN RETURN jsonb_build_object('status','daily_all_teams_limit'); END IF;

 -- Serialize with treasure edits; no client-supplied probability or equipped flag.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 snapshot:=farm_v2_terrace.treasure_snapshot_at(p_actor,p_at);
 wheel_state:=snapshot#>'{effects,dao_wheel}';
 IF snapshot->>'status' IS DISTINCT FROM 'ok' OR jsonb_typeof(wheel_state) IS DISTINCT FROM 'boolean'
   THEN RETURN jsonb_build_object('status','treasure_unavailable'); END IF;
 wheel:=(wheel_state='true'::jsonb);
 tier:=farm_v2_terrace.event_tier_for_ticket(floor(random()*100)::int,wheel);
 answer:=jsonb_build_object('status',CASE WHEN tier='none' THEN 'none' ELSE 'pending' END,'tier',tier,
  'ambient_id',p_ambient,'remaining',least(2-per_team,8-all_teams),'day_key',c.day_key,'week_key',c.week_key);
 INSERT INTO farm_v2_terrace.event_interactions(team_id,week_key,actor_id,day_key,request_id,ambient_id,source,tier,wheel_applied,occurred_at,receipt)
 VALUES(p_team,c.week_key,p_actor,c.day_key,p_request,p_ambient,p_source,tier,wheel,p_at,answer);
 RETURN answer;
END $$;

CREATE FUNCTION farm_v2_terrace.event_interact_at(p_team uuid,p_actor uuid,p_request uuid,p_ambient text,p_at timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT farm_v2_terrace.event_apply_at(p_team,p_actor,p_request,p_ambient,'manual',p_at);
$$;

-- Validated ordered list only. Reuses the separate paid-entitlement / team opt-in
-- synthetic fixtures and the same quota. No event targets are selected here.
CREATE FUNCTION farm_v2_terrace.auto_events_run_at(p_team uuid,p_actor uuid,p_expected_day date,p_plan text[],p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; gate text; old_run farm_v2_terrace.auto_event_runs%ROWTYPE;
 p text; response jsonb; interactions jsonb:='[]'::jsonb; remaining int;
 per_team int; all_teams int; tried int:=0; applied int:=0;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_expected_day IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF p_plan IS NULL OR cardinality(p_plan) NOT BETWEEN 1 AND 3 OR array_ndims(p_plan)<>1 OR array_lower(p_plan,1)<>1 OR
    EXISTS (SELECT 1 FROM unnest(p_plan) elem WHERE farm_v2_terrace.event_allowed_ambient(elem) IS DISTINCT FROM true)
   THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF c.day_key<>p_expected_day THEN RETURN jsonb_build_object('status','stale_day'); END IF;
 gate:=farm_v2_terrace.event_lock_at(p_team,p_actor,c.week_key,c.day_key,p_at);
 IF gate<>'ok' THEN RETURN jsonb_build_object('status',gate); END IF;
 SELECT * INTO old_run FROM farm_v2_terrace.auto_event_runs a WHERE a.team_id=p_team AND a.week_key=c.week_key
 AND a.actor_id=p_actor AND a.day_key=c.day_key;
 IF FOUND THEN
   IF old_run.ordered_plan IS DISTINCT FROM p_plan THEN RETURN jsonb_build_object('status','plan_conflict'); END IF;
   RETURN old_run.receipt;
 END IF;
 PERFORM 1 FROM farm_v2_terrace.auto_hit_entitlement WHERE actor_id=p_actor AND granted_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 PERFORM 1 FROM farm_v2_terrace.auto_hit_opt_in WHERE team_id=p_team AND actor_id=p_actor AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 SELECT count(*) FILTER (WHERE team_id=p_team),count(*) INTO per_team,all_teams
 FROM farm_v2_terrace.event_interactions WHERE actor_id=p_actor AND week_key=c.week_key AND day_key=c.day_key;
 remaining:=greatest(0,least(3-per_team,9-all_teams));
 FOREACH p IN ARRAY p_plan LOOP
  EXIT WHEN tried>=remaining;
  tried:=tried+1;
  response:=farm_v2_terrace.event_apply_at(p_team,p_actor,gen_random_uuid(),p,'auto',p_at);
  IF response->>'status' IN ('none','pending') THEN applied:=applied+1; END IF;
  interactions:=interactions||jsonb_build_array(response);
 END LOOP;
 response:=jsonb_build_object('status','ok','day_key',c.day_key,'week_key',c.week_key,'attempts',tried,
 'applied',applied,'initial_remaining',remaining,'interactions',interactions);
 INSERT INTO farm_v2_terrace.auto_event_runs(team_id,week_key,actor_id,day_key,ordered_plan,receipt,ran_at)
 VALUES(p_team,c.week_key,p_actor,c.day_key,p_plan,response,p_at);
 RETURN response;
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.event_allowed_ambient(text),
 farm_v2_terrace.event_tier_for_ticket(integer,boolean),farm_v2_terrace.event_isolation_enabled(),
 farm_v2_terrace.event_snapshot_at(uuid,uuid,timestamptz),farm_v2_terrace.event_lock_at(uuid,uuid,date,date,timestamptz),
 farm_v2_terrace.event_apply_at(uuid,uuid,uuid,text,text,timestamptz),farm_v2_terrace.event_interact_at(uuid,uuid,uuid,text,timestamptz),
 farm_v2_terrace.auto_events_run_at(uuid,uuid,date,text[],timestamptz)
 FROM PUBLIC,anon,authenticated;
COMMIT;
