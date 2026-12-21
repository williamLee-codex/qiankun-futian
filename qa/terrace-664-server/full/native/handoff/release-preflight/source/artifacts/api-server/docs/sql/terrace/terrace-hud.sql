-- Synthetic read-only HUD candidate. No live account, legacy session, or provider integration.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regprocedure('farm_v2_terrace.clock_at(timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.event_isolation_enabled()') IS NULL
 OR to_regprocedure('farm_v2_terrace.fruit_shop_balance_at(uuid,timestamp with time zone)') IS NULL
 OR to_regclass('farm_v2_terrace.event_interactions') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hit_opt_in') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_HUD_SYNTHETIC_ONLY'; END IF;
END $guard$;

-- Fixture metadata, not registration. No fallback that derives a name, badge or deed from a user ID or auto entitlement.
CREATE TABLE farm_v2_terrace.hud_team_fixture_profiles (
 team_id uuid NOT NULL, week_key date NOT NULL,
 name text NOT NULL CHECK(name<>''),
 badge text NOT NULL CHECK(badge ~ '^(0[1-9]|1[0-9]|2[0-4])$'),
 name_deed boolean NOT NULL,
 PRIMARY KEY(team_id,week_key), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);
ALTER TABLE farm_v2_terrace.hud_team_fixture_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.hud_team_fixture_profiles FROM PUBLIC,anon,authenticated;

CREATE FUNCTION farm_v2_terrace.hud_snapshot_at(p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; shown_week date; member_teams int; total_events int; base_marks bigint; entitled boolean;
 teams jsonb;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 shown_week:=CASE WHEN c.opens THEN c.week_key ELSE c.week_key-7 END;
 SELECT count(*) INTO member_teams FROM farm_v2_terrace.members m WHERE m.week_key=shown_week
   AND m.actor_id=p_actor AND m.active AND m.joined_at<=p_at;
 IF member_teams>3 THEN RETURN jsonb_build_object('status','roster_unavailable'); END IF;
 SELECT coalesce(sum(marks),0) INTO base_marks FROM farm_v2_terrace.hit_log h
 WHERE h.actor_id=p_actor AND h.week_key=shown_week AND h.occurred_at<=p_at;
 SELECT EXISTS(SELECT 1 FROM farm_v2_terrace.auto_hit_entitlement e WHERE e.actor_id=p_actor AND e.granted_at<=p_at)
   INTO entitled;
 SELECT count(*) INTO total_events FROM farm_v2_terrace.event_interactions e
 WHERE e.actor_id=p_actor AND e.week_key=shown_week AND e.day_key=c.day_key AND e.occurred_at<=p_at;

 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'team_id',w.team_id,'name',p.name,'badge',p.badge,'name_deed',p.name_deed,'member_count',roster.active_count,
  'layer',w.layer,'scene',CASE WHEN w.layer=13 OR NOT w.sealed THEN NULL ELSE lpad(w.scenes[w.layer]::text,2,'0') END,
  'spring',w.sealed AND w.layer=1,'buzhou',w.sealed AND w.layer=13,'progress',w.effective_progress,
  'obstacles',CASE WHEN w.sealed THEN native_tiles.tiles ELSE '[]'::jsonb END,
  'hit_remaining',CASE WHEN c.opens AND w.sealed THEN greatest(0,3-h.used) ELSE NULL END,
  'event_remaining',CASE WHEN c.opens AND w.sealed THEN greatest(0,least(3-e.used,9-total_events)) ELSE NULL END,
  'auto_enabled',entitled AND coalesce(flag.enabled,false)
 ) ORDER BY w.team_id),'[]'::jsonb) INTO teams
 FROM farm_v2_terrace.members m JOIN farm_v2_terrace.week_runs w USING(team_id,week_key)
 LEFT JOIN farm_v2_terrace.hud_team_fixture_profiles p USING(team_id,week_key)
 LEFT JOIN farm_v2_terrace.auto_hit_opt_in flag ON flag.team_id=w.team_id AND flag.actor_id=p_actor
 CROSS JOIN LATERAL(SELECT count(*) active_count FROM farm_v2_terrace.members r
   WHERE r.team_id=w.team_id AND r.week_key=shown_week AND r.active AND r.joined_at<=p_at) roster
 CROSS JOIN LATERAL(SELECT count(*) used FROM farm_v2_terrace.hit_log h
   WHERE h.team_id=w.team_id AND h.week_key=shown_week AND h.actor_id=p_actor AND h.day_key=c.day_key AND h.occurred_at<=p_at) h
 CROSS JOIN LATERAL(SELECT count(*) used FROM farm_v2_terrace.event_interactions e
   WHERE e.team_id=w.team_id AND e.week_key=shown_week AND e.actor_id=p_actor AND e.day_key=c.day_key AND e.occurred_at<=p_at) e
 CROSS JOIN LATERAL(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.slot,'slot',o.slot,'material',o.material,
     'damage',o.damage,'capacity',o.capacity) ORDER BY o.slot),'[]'::jsonb) tiles FROM farm_v2_terrace.obstacles o
   WHERE o.team_id=w.team_id AND o.week_key=shown_week AND o.layer=w.layer) native_tiles
 WHERE m.actor_id=p_actor AND m.week_key=shown_week AND m.active AND m.joined_at<=p_at;
 RETURN jsonb_build_object('status','ok','phase',CASE WHEN c.opens THEN 'active' ELSE 'blackout' END,
  'week_key',shown_week,'day_key',CASE WHEN c.opens THEN c.day_key ELSE NULL END,
  'settles_at',((shown_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei',
  'next_open_at',CASE WHEN NOT c.opens THEN (c.week_key+time '08:00') AT TIME ZONE 'Asia/Taipei' ELSE NULL END,
  'fruit',farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at),'base_marks',base_marks,
  'auto_entitled',entitled,'teams',teams);
END $$;
-- Set one absolute opt-in value. A future trusted service must resolve identity/time.
-- Not a purchase, scheduler trigger or auto-renew.
CREATE FUNCTION farm_v2_terrace.hud_set_auto_at(p_team uuid,p_actor uuid,p_enabled boolean,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_enabled IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 PERFORM 1 FROM farm_v2_terrace.week_runs w WHERE w.team_id=p_team AND w.week_key=c.week_key AND w.sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members m WHERE m.team_id=p_team AND m.week_key=c.week_key AND m.actor_id=p_actor
   AND m.active AND m.joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 PERFORM 1 FROM farm_v2_terrace.auto_hit_entitlement e WHERE e.actor_id=p_actor AND e.granted_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 INSERT INTO farm_v2_terrace.auto_hit_opt_in AS existing(team_id,actor_id,enabled) VALUES(p_team,p_actor,p_enabled)
 ON CONFLICT (team_id,actor_id) DO UPDATE SET enabled=EXCLUDED.enabled WHERE existing.enabled IS DISTINCT FROM EXCLUDED.enabled;
 RETURN jsonb_build_object('status','ok','team_id',p_team,'auto_enabled',p_enabled);
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.hud_snapshot_at(uuid,timestamptz),
 farm_v2_terrace.hud_set_auto_at(uuid,uuid,boolean,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
