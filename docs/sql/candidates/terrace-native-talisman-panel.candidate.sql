-- Native talisman panel only; leave the deployed native_basic grid unchanged.
BEGIN;
DO $guard$
DECLARE owner_oid oid;
 n regprocedure:=to_regprocedure('farm_v2_terrace.read_native_grid_base_at_v1(uuid,timestamptz)');
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF n IS NULL OR to_regprocedure('farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.live_clock_v1(timestamptz)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.ordinary_team_identity_v1') IS NULL
 OR to_regclass('farm_v2_terrace.native_mark_effects_v1') IS NULL
 OR to_regclass('farm_v2_terrace.native_fruit_talisman_v1') IS NULL
 OR to_regclass('farm_v2_terrace.talisman_native_control_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') IS NOT NULL
 OR EXISTS(SELECT FROM pg_proc WHERE oid=n AND (proowner<>owner_oid OR prosecdef))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('anon',n,'EXECUTE')
 OR has_function_privilege('authenticated',n,'EXECUTE')
 OR has_function_privilege('service_role',n,'EXECUTE')
 OR has_function_privilege('farm_v2_runtime',n,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_NATIVE_BASE_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_CLOSED_GATE_REQUIRED'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $panel$
DECLARE p_at timestamptz:=current_timestamp; c record; s farm_v2_terrace.team_seats_v1%ROWTYPE; phase smallint;
 base jsonb; panel_bag jsonb; effects jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled)
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF NOT FOUND OR c.week IS NULL OR c.weekly_closed IS DISTINCT FROM false THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN
  RETURN jsonb_build_object('status',CASE WHEN EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
    WHERE (week,occupant_id)=(c.week,p_actor) AND seated_at<=p_at)
    THEN 'team_selection_required' ELSE 'not_member' END);
 END IF;
 IF s.week IS DISTINCT FROM c.week OR NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i
   WHERE (i.week,i.team_id)=(s.week,s.team_id))
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 -- Exact deployed native projection, never the legacy fallback. Same STABLE statement snapshot.
 base:=farm_v2_terrace.read_native_grid_base_at_v1(p_actor,p_at);
 IF base->>'status' IS DISTINCT FROM 'ok' THEN
   RETURN jsonb_build_object('status',CASE WHEN base->>'status' IN ('weekly_closed','not_member','team_selection_required') THEN base->>'status' ELSE 'not_published' END); END IF;
 IF base->>'snapshot_kind' IS DISTINCT FROM 'native_basic'
 OR base->>'teamId' IS DISTINCT FROM s.team_id::text
 OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD')
 OR jsonb_typeof(base->'layer') IS DISTINCT FROM 'number'
 OR coalesce(base->>'layer','') !~ '^([1-9]|1[0-3])$'
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 phase:=(base->>'layer')::smallint;
 IF phase=13 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT coalesce(jsonb_object_agg(upper(right(item_id,3)),quantity),'{}') INTO panel_bag
 FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id~'^farm_tian_gong_t(0[1-9]|1[0-2])$' AND quantity>0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'name',label.name,'remaining',sp.remaining) ORDER BY sp.id),'[]')
 INTO effects FROM (
   SELECT talisman AS id,remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE (actor_id,week,team_id,joined_at)=(p_actor,s.week,s.team_id,s.seated_at)
    AND remaining>0 AND activated_at<=p_at AND NOT (phase=13 AND talisman='T05')
   UNION ALL
   SELECT spell,1 FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE
    (actor_id,week,team_id,joined_at,layer_no)=(p_actor,s.week,s.team_id,s.seated_at,phase) AND activated_at<=p_at
 ) sp JOIN (VALUES('T01','天工保底符'),('T02','天工增擊符'),('T03','天工滿印符'),('T05','天工裂地符'),
   ('T07','天工豐收符'),('T08','朱果賜福符'),('T09','菩提賜福符'),('T10','造化賜福符'),
   ('T11','天工感應符'),('T12','天工問道符')) label(id,name) ON label.id=sp.id;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),
  'layer',phase,'bag',panel_bag,'effects',effects);
END $panel$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(uuid) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('anon','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;
COMMIT;
