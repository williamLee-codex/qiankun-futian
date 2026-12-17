-- Synthetic Section 9 proof only. Do not deploy or allow player invocations.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
    OR current_database() <> 'postgres'
    OR pg_catalog.inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR to_regprocedure('farm_v2_terrace.hit_at(uuid,uuid,uuid,integer,integer,timestamp with time zone)') IS NULL
    OR to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
    OR to_regclass('farm_v2_terrace.week_runs') IS NULL
    OR to_regclass('farm_v2_terrace.members') IS NULL
    OR to_regclass('farm_v2_terrace.hit_log') IS NULL
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
    OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('farm_v2_terrace','public','pg_catalog','information_schema')
      AND nspname NOT LIKE 'pg\_%' ESCAPE '\') THEN
   RAISE EXCEPTION 'TERRACE_AUTO_SYNTHETIC_ONLY';
 END IF;
END $guard$;

-- Fixtures only; not entitlement issuance, purchase or billing tables.
CREATE TABLE farm_v2_terrace.auto_hit_entitlement (
 actor_id uuid PRIMARY KEY, granted_at timestamptz NOT NULL CHECK(isfinite(granted_at))
);
CREATE TABLE farm_v2_terrace.auto_hit_opt_in (
 team_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES farm_v2_terrace.auto_hit_entitlement,
 enabled boolean NOT NULL DEFAULT false, PRIMARY KEY (team_id,actor_id)
);
CREATE TABLE farm_v2_terrace.auto_hit_runs (
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, day_key date NOT NULL,
 ordered_plan jsonb NOT NULL CHECK(jsonb_typeof(ordered_plan)='array'),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 ran_at timestamptz NOT NULL CHECK(isfinite(ran_at)),
 PRIMARY KEY(team_id,week_key,actor_id,day_key),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
ALTER TABLE farm_v2_terrace.auto_hit_entitlement ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hit_opt_in ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hit_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.auto_hit_entitlement,farm_v2_terrace.auto_hit_opt_in,farm_v2_terrace.auto_hit_runs
 FROM PUBLIC, anon, authenticated;

-- Trusted fixture time and ordered plan only; no invention of targeting or event policy.
-- The future scheduler must issue the appropriate expected Taipei daily key, never catch
-- up inside a different day, and has no access to a production migration in this draft.
CREATE FUNCTION farm_v2_terrace.auto_hit_run_at(
 p_team uuid,p_actor uuid,p_expected_day date,p_ordered_plan jsonb,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; old_run farm_v2_terrace.auto_hit_runs%ROWTYPE;
 t jsonb; target_layer int; target_slot int;
 hits jsonb:='[]'::jsonb; res jsonb; remaining int;
 tried int:=0; applied int:=0;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
    OR current_database()<>'postgres' OR pg_catalog.inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_expected_day IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
    THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF p_ordered_plan IS NULL OR jsonb_typeof(p_ordered_plan)<>'array'
    THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
 IF jsonb_array_length(p_ordered_plan) NOT BETWEEN 1 AND 3
    THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
 FOR t IN SELECT item FROM jsonb_array_elements(p_ordered_plan) AS x(item) LOOP
   IF jsonb_typeof(t)<>'object' THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
   IF NOT (t ? 'layer' AND t ? 'slot') OR t-'layer'-'slot'<>'{}'::jsonb OR
      jsonb_typeof(t->'layer') IS DISTINCT FROM 'number' OR jsonb_typeof(t->'slot') IS DISTINCT FROM 'number' OR
      t->>'layer' !~ '^[1-9][0-9]?$' OR t->>'slot' !~ '^[1-9][0-9]{0,2}$'
      THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
   target_layer:=(t->>'layer')::int; target_slot:=(t->>'slot')::int;
   IF target_layer NOT BETWEEN 1 AND 13 OR target_slot NOT BETWEEN 1 AND 110 OR (target_layer=13 AND target_slot<>1)
      THEN RETURN jsonb_build_object('status','invalid_plan'); END IF;
 END LOOP;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF c.day_key<>p_expected_day THEN RETURN jsonb_build_object('status','stale_day'); END IF;

 -- Take the same order as hit_at. All calls, including manual hits and retries,
 -- serialize on this team/week. Strict plan validation precedes claiming a day.
 PERFORM 1 FROM farm_v2_terrace.week_runs w WHERE w.team_id=p_team AND w.week_key=c.week_key AND w.sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members m WHERE m.team_id=p_team AND m.week_key=c.week_key
   AND m.actor_id=p_actor AND m.active AND m.joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO old_run FROM farm_v2_terrace.auto_hit_runs a WHERE a.team_id=p_team AND a.week_key=c.week_key
   AND a.actor_id=p_actor AND a.day_key=c.day_key;
 IF FOUND THEN
   IF old_run.ordered_plan IS DISTINCT FROM p_ordered_plan THEN RETURN jsonb_build_object('status','plan_conflict'); END IF;
   RETURN old_run.receipt;
 END IF;
 PERFORM 1 FROM farm_v2_terrace.auto_hit_entitlement e WHERE e.actor_id=p_actor AND e.granted_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 PERFORM 1 FROM farm_v2_terrace.auto_hit_opt_in o WHERE o.team_id=p_team AND o.actor_id=p_actor AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 SELECT greatest(0,3-count(*)) INTO remaining FROM farm_v2_terrace.hit_log h WHERE h.team_id=p_team
   AND h.week_key=c.week_key AND h.actor_id=p_actor AND h.day_key=c.day_key;

 FOR t IN SELECT item FROM jsonb_array_elements(p_ordered_plan) WITH ORDINALITY AS x(item,position) ORDER BY position LOOP
   EXIT WHEN tried>=remaining;
   tried:=tried+1;
   res:=farm_v2_terrace.hit_at(p_team,p_actor,gen_random_uuid(),(t->>'layer')::int,(t->>'slot')::int,p_at);
   IF res->>'status'='ok' THEN applied:=applied+1; END IF;
   hits:=hits||jsonb_build_array(res);
 END LOOP;
 res:=jsonb_build_object('status','ok','week_key',c.week_key,'day_key',c.day_key,'attempts',tried,
     'applied',applied,'initial_remaining',remaining,'hits',hits);
 INSERT INTO farm_v2_terrace.auto_hit_runs(team_id,week_key,actor_id,day_key,ordered_plan,receipt,ran_at)
 VALUES (p_team,c.week_key,p_actor,c.day_key,p_ordered_plan,res,p_at);
 RETURN res;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.auto_hit_run_at(uuid,uuid,date,jsonb,timestamptz)
 FROM PUBLIC, anon, authenticated;
COMMIT;
