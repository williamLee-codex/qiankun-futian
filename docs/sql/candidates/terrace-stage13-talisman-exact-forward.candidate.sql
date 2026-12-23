-- Narrow owner-authority extension; no flags, grants or player data modified.
-- Stage13 T11/T12 remain unavailable until the independent event settlement is approved.
BEGIN;
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='a5078f34808ae2677946c41c92d05b70')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='a8aa8fcad34408d650a137866dabc985')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_gonggong_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='1bee063cce1b4134996806e8aaf46253')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='1e163fc8d888570b16534294c9eb61bc') THEN RAISE EXCEPTION 'TERRACE_STAGE13_OWNER_BODY_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,
 p_operation text,p_id text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $talisman$
DECLARE action_ text; params jsonb; previous jsonb; cap integer;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_request LIKE 'auto-hunt:v1:%' OR p_request LIKE 'auto-event:v1:%'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_id IS NULL
 OR p_operation IS NULL OR p_operation NOT IN ('talisman','damage')
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 cap:=(ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[p_layer];
 IF p_layer=13 AND (p_operation<>'talisman' OR p_id NOT IN ('T01','T02','T03','T11','T12')) THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 IF p_operation='damage' THEN
   IF p_id NOT IN ('T04','T06') OR (p_id='T04')<>(p_slot IS NOT NULL)
     OR (p_slot IS NOT NULL AND (p_slot<0 OR p_slot>=cap)) THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman/damage';
   params:=jsonb_build_object('id',p_id,'slot',p_slot);
 ELSE
   IF p_slot IS NOT NULL OR p_id NOT IN ('T01','T02','T03','T05','T07','T08','T09','T10','T11','T12')
   THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman';
   params:=jsonb_build_object('id',p_id);
 END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=(p_attempt,p_actor::text,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE
  (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_request,p_team,p_week,p_layer,p_operation,params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 -- The fortune effects are only meaningful when actual event delivery is open.
 IF p_layer=13 THEN
   PERFORM FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
   -- Stage 13 event payout remains closed until separately approved and verified.
   IF p_id IN ('T11','T12') THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 IF p_id IN ('T11','T12') THEN
   PERFORM FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 IF p_operation='damage' THEN
   RETURN farm_v2_terrace.commit_private_damage_spell_v1(p_actor,p_request,p_team,p_week,p_layer,p_id,p_slot);
 ELSIF p_id IN ('T07','T08','T09','T10') THEN
   RETURN farm_v2_terrace.activate_native_fruit_talisman_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 ELSE
   RETURN farm_v2_terrace.activate_native_mark_effect_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 END IF;
END $talisman$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(p_actor uuid)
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
 IF phase=13 THEN
   base:=farm_v2_terrace.read_native_gonggong_panel_v1(p_actor);
   IF base->>'status' IS DISTINCT FROM 'ok' OR base->>'teamId' IS DISTINCT FROM s.team_id::text
   OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD') OR base->'layer' IS DISTINCT FROM '13'::jsonb
   OR base->'open' IS DISTINCT FROM 'true'::jsonb THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 SELECT coalesce(jsonb_object_agg(upper(right(item_id,3)),quantity),'{}') INTO panel_bag
 FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id~'^farm_tian_gong_t(0[1-9]|1[0-2])$' AND quantity>0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'name',label.name,'remaining',sp.remaining) ORDER BY sp.id),'[]')
 INTO effects FROM (
   SELECT talisman AS id,remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE (actor_id,week,team_id,joined_at)=(p_actor,s.week,s.team_id,s.seated_at)
    AND remaining>0 AND activated_at<=p_at AND NOT (phase=13 AND talisman='T05')
   UNION ALL
   SELECT spell,1 FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE
    (actor_id,week,team_id,joined_at,layer_no)=(p_actor,s.week,s.team_id,s.seated_at,phase) AND activated_at<=p_at AND phase<=12
 ) sp JOIN (VALUES('T01','天工保底符'),('T02','天工增擊符'),('T03','天工滿印符'),('T05','天工裂地符'),
   ('T07','天工豐收符'),('T08','朱果賜福符'),('T09','菩提賜福符'),('T10','造化賜福符'),
   ('T11','天工感應符'),('T12','天工問道符')) label(id,name) ON label.id=sp.id;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),
  'layer',phase,'bag',panel_bag,'effects',effects);
END $panel$;
DO $verify$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='f62f7a53826ac51acd17ced561c68c85')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='26e7296015cb65ae607bcda8fee951c7')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_function_privilege(r,'farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE') OR has_function_privilege(r,'farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_STAGE13_OWNER_OR_ACL_DRIFT'; END IF;
END $verify$;
COMMIT;
