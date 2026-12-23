-- Closed read-only projection of the existing Gonggong native authority.
-- No mutation function changes, no table grants, no synthetic data.
BEGIN;
DO $guard$
DECLARE owner_oid oid; n regprocedure:=to_regprocedure('farm_v2_terrace.read_native_grid_base_at_v1(uuid,timestamptz)');
 g regprocedure:=to_regprocedure('farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)');
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF n IS NULL OR g IS NULL
 OR to_regprocedure('farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.live_clock_v1(timestamptz)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.ordinary_team_identity_v1') IS NULL
 OR to_regclass('farm_v2_terrace.live_seat_day_v1') IS NULL
 OR to_regclass('farm_v2_terrace.live_gonggong_v1') IS NULL
 OR to_regclass('farm_v2_terrace.live_tile_geometry_v1') IS NULL
 OR to_regclass('farm_v2_terrace.gonggong_control_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.read_native_gonggong_panel_v1(uuid)') IS NOT NULL
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=n AND proowner=owner_oid AND NOT prosecdef)
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=g AND proowner=owner_oid AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog'])
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND rolcanlogin
    AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('farm_v2_runtime',current_user,'MEMBER')
 OR NOT has_schema_privilege('farm_v2_runtime','farm_v2_terrace','USAGE')
 OR has_function_privilege('farm_v2_runtime',n,'EXECUTE')
 OR has_function_privilege('authenticated',n,'EXECUTE') OR has_function_privilege('anon',n,'EXECUTE')
 OR has_function_privilege('service_role',n,'EXECUTE')
 THEN RAISE EXCEPTION 'GONGGONG_PANEL_NATIVE_BASE_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'GONGGONG_PANEL_CLOSED_GATE_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_terrace.read_native_gonggong_panel_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $panel$
DECLARE p_at timestamptz:=statement_timestamp(); c record; s farm_v2_terrace.team_seats_v1%ROWTYPE;
 base jsonb; phase int; stone_open boolean; all_clear boolean; panel_open boolean; used_marks int;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled)
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF NOT FOUND OR c.week IS NULL OR c.weekly_closed IS DISTINCT FROM false
 THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN RETURN jsonb_build_object('status',CASE WHEN EXISTS(
  SELECT FROM farm_v2_terrace.team_seats_v1 WHERE (week,occupant_id)=(c.week,p_actor) AND seated_at<=p_at)
  THEN 'team_selection_required' ELSE 'not_member' END); END IF;
 IF s.week IS DISTINCT FROM c.week OR s.occupant_id IS DISTINCT FROM p_actor OR s.seated_at>p_at
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(s.week,s.team_id))
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 base:=farm_v2_terrace.read_native_grid_base_at_v1(p_actor,p_at);
 IF base->>'status' IS DISTINCT FROM 'ok' THEN
  RETURN jsonb_build_object('status',CASE WHEN base->>'status' IN ('weekly_closed','not_member','team_selection_required') THEN base->>'status' ELSE 'not_published' END); END IF;
 IF base->>'snapshot_kind' IS DISTINCT FROM 'native_basic' OR base->>'teamId' IS DISTINCT FROM s.team_id::text
 OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD') OR jsonb_typeof(base->'layer') IS DISTINCT FROM 'number'
 OR coalesce(base->>'layer','') !~ '^([1-9]|1[0-3])$'
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 phase:=(base->>'layer')::int;
 -- Match the native mutation's exact 12-layer/664-row geometry checks.
 IF (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(s.week,s.team_id))<>12
 OR (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(s.week,s.team_id))<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.live_layers_v1 l WHERE (l.week,l.team_id)=(s.week,s.team_id)
 AND (l.layer_no NOT BETWEEN 1 AND 12 OR l.slot_count IS DISTINCT FROM (ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[l.layer_no]))
 OR EXISTS(SELECT 1 FROM farm_v2_terrace.live_layers_v1 l LEFT JOIN farm_v2_terrace.live_tiles_v1 t USING(week,team_id,layer_no)
 LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
 WHERE (l.week,l.team_id)=(s.week,s.team_id) GROUP BY l.layer_no,l.slot_count
 HAVING count(t.slot)<>l.slot_count OR count(g.slot)<>l.slot_count)
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 SELECT NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(s.week,s.team_id) AND barrier IS DISTINCT FROM 0) INTO all_clear;
 IF (phase=13) IS DISTINCT FROM all_clear THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 SELECT is_open INTO stone_open FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(s.week,s.team_id);
 IF phase=13 AND (NOT FOUND OR stone_open IS NULL) THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 panel_open:=phase=13 AND all_clear AND coalesce(stone_open,false);
 SELECT mark_taps INTO used_marks FROM farm_v2_terrace.live_seat_day_v1 WHERE (week,team_id,seat_no,day)=(s.week,s.team_id,s.seat_no,c.day);
 used_marks:=coalesce(used_marks,0);
 IF used_marks<0 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),'layer',13,
 'open',panel_open,'remaining',CASE WHEN panel_open THEN greatest(0,3-used_marks) ELSE 0 END);
END $panel$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_gonggong_panel_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_gonggong_panel_v1(uuid) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND NOT enabled)
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('anon','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'GONGGONG_PANEL_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;
COMMIT;
