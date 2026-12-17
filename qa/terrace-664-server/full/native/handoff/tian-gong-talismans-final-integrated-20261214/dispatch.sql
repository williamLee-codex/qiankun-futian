-- Local native integration only. Private inputs must be resolved by the existing
-- Farm server before calling; never publish this synthetic RPC on a hosted DB.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.tian_damage_history') IS NULL
 OR to_regclass('farm_v2_terrace.tian_gong_fruit_queue') IS NULL
 OR to_regclass('farm_v2_terrace.tian_event_effects') IS NULL
 THEN RAISE EXCEPTION 'TIAN_COMBINED_DISPATCH_LOCAL_ONLY'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.tian_gong_approved_use_at(
 p_actor uuid,p_key uuid,p_team uuid,p_week date,p_id text,p_layer int,p_slot int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_key IS NULL OR p_team IS NULL OR p_week IS NULL OR p_id IS NULL OR p_at IS NULL
 OR NOT isfinite(p_at) OR NOT isfinite(p_week) OR p_id !~ '^T(0[1-9]|1[0-2])$'
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF p_id IN('T04','T05','T06','T07','T08','T09','T10') AND EXISTS(
  SELECT 1 FROM farm_v2_terrace.week_runs w JOIN farm_v2_terrace.members m USING(team_id,week_key)
  WHERE w.team_id=p_team AND w.week_key=p_week AND w.sealed AND w.layer=13 AND m.actor_id=p_actor AND m.active
 ) AND NOT EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_key)
 THEN RETURN jsonb_build_object('status','buzhou_talisman_unavailable'); END IF;
 IF p_id IN('T01','T02','T03','T05','T11','T12') THEN
   IF p_layer IS NOT NULL OR p_slot IS NOT NULL THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
   IF p_id IN('T11','T12') THEN RETURN farm_v2_terrace.tian_event_activate_at(p_actor,p_key,p_team,p_id,p_week,p_at); END IF;
   RETURN farm_v2_terrace.tian_mark_activate_at(p_actor,p_key,p_team,p_id,p_week,p_at);
 END IF;
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF p_id='T04' THEN
   IF p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 110 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 ELSIF p_slot IS NOT NULL THEN RETURN jsonb_build_object('status','invalid_input');
 END IF;
 IF p_id IN('T04','T06') THEN
   RETURN farm_v2_terrace.tian_damage_use_at(p_actor,p_key,p_team,p_id,p_week,p_layer,p_slot,p_at);
 END IF;
 RETURN farm_v2_terrace.tian_gong_activate_fruit_at(p_actor,p_key,p_team,p_layer::smallint,p_id,p_at);
END $$;

CREATE FUNCTION farm_v2_terrace.tian_gong_approved_effects_at(p_actor uuid,p_team uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; current_layer smallint;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_team IS NULL OR p_at IS NULL OR p_week IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week OR NOT c.opens THEN RETURN jsonb_build_object('status','not_available'); END IF;
 SELECT w.layer INTO current_layer FROM farm_v2_terrace.week_runs w JOIN farm_v2_terrace.members m USING(team_id,week_key)
 WHERE w.team_id=p_team AND w.week_key=p_week AND w.sealed AND m.actor_id=p_actor AND m.active AND m.joined_at<=p_at;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_available'); END IF;
 RETURN jsonb_build_object('status','ok','effects',coalesce((
  SELECT jsonb_agg(jsonb_build_object('id',ef.id,'name',items.label,'remaining',ef.remaining,'unit',ef.unit,
    'usable_here',ef.available) ORDER BY ef.id)
  FROM (
   SELECT e.id,e.remaining,CASE WHEN e.id='T05' THEN '敲擊' ELSE '印記敲擊' END AS unit,
      (current_layer<>13 OR e.id IN('T01','T02','T03')) AS available
   FROM farm_v2_terrace.tian_mark_effects e WHERE e.actor_id=p_actor AND e.team_id=p_team AND e.week_key=p_week
      AND e.activated_at<=p_at AND e.remaining>0
   UNION ALL
   SELECT e.id,e.remaining,'自然互動',true FROM farm_v2_terrace.tian_event_effects e WHERE e.actor_id=p_actor AND e.team_id=p_team
      AND e.week_key=p_week AND e.activated_at<=p_at AND e.remaining>0
   UNION ALL
   SELECT e.id,1,'本層結算',true FROM farm_v2_terrace.tian_gong_fruit_queue e WHERE e.actor_id=p_actor AND e.team_id=p_team
      AND e.week_key=p_week AND e.layer=current_layer AND e.queued_at<=p_at AND e.expired_at IS NULL
  ) ef JOIN farm_v2_terrace.tian_gong_catalog items USING(id)
 ),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_gong_approved_use_at(uuid,uuid,uuid,date,text,int,int,timestamptz),
 farm_v2_terrace.tian_gong_approved_effects_at(uuid,uuid,date,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
