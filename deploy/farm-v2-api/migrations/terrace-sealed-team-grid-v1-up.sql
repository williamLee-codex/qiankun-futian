-- Apply after week/team, counters, tap geometry and sealed terrain.
-- Teams are never created here; only prepare the grid for an existing team week.
BEGIN;
CREATE FUNCTION farm_v2_terrace.seed_sealed_team_grid_v1(p_week date,p_team uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $seed$
DECLARE existing_layers int; existing_tiles int; existing_geometry int;
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_team IS NULL
 THEN RAISE EXCEPTION 'TERRACE_SEED_INVALID_SCOPE' USING ERRCODE='22023'; END IF;
 -- Same ordered lock as the native tap and receipt writers.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_SEED_NO_TEAM_WEEK'; END IF;
 SELECT count(*) INTO existing_layers FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team);
 SELECT count(*) INTO existing_tiles FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team);
 SELECT count(*) INTO existing_geometry FROM farm_v2_terrace.live_tile_geometry_v1 WHERE (week,team_id)=(p_week,p_team);
 IF existing_layers=0 AND existing_tiles=0 AND existing_geometry=0 THEN
  INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no)
  SELECT DISTINCT p_week,p_team,layer FROM farm_v2_terrace.sealed_terrain_v1 ORDER BY layer;
  INSERT INTO farm_v2_terrace.live_tiles_v1(week,team_id,layer_no,slot_count,slot,material,barrier)
  SELECT p_week,p_team,s.layer,l.slot_count,s.slot,s.kind,s.initial_barrier FROM farm_v2_terrace.sealed_terrain_v1 s
  JOIN farm_v2_terrace.live_layers_v1 l ON (l.week,l.team_id,l.layer_no)=(p_week,p_team,s.layer)
  ORDER BY s.layer,s.slot;
  INSERT INTO farm_v2_terrace.live_tile_geometry_v1(week,team_id,layer_no,slot,grid_row,grid_col,has_water_edge)
  SELECT p_week,p_team,layer,slot,grid_row,grid_col,water_edge FROM farm_v2_terrace.sealed_terrain_v1 ORDER BY layer,slot;
 ELSIF existing_layers<>12 OR existing_tiles<>664 OR existing_geometry<>664
 THEN RAISE EXCEPTION 'TERRACE_SEED_EXISTING_LAYOUT_INCOMPLETE'; END IF;
 -- A repeated request never resets damage or replaces a different layout.
 IF EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 s
   LEFT JOIN farm_v2_terrace.live_tiles_v1 t ON (t.week,t.team_id,t.layer_no,t.slot)=(p_week,p_team,s.layer,s.slot)
   LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g ON (g.week,g.team_id,g.layer_no,g.slot)=(p_week,p_team,s.layer,s.slot)
   WHERE (t.material,g.grid_row,g.grid_col,g.has_water_edge) IS DISTINCT FROM
         (s.kind,s.grid_row,s.grid_col,s.water_edge))
 THEN RAISE EXCEPTION 'TERRACE_SEED_EXISTING_LAYOUT_MISMATCH'; END IF;
 RETURN CASE WHEN existing_layers=0 THEN 'seeded' ELSE 'unchanged' END;
END $seed$;
REVOKE ALL ON FUNCTION farm_v2_terrace.seed_sealed_team_grid_v1(date,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
