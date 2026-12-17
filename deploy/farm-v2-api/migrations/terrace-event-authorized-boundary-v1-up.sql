-- Scoped live interactivity. Existing native event control remains disabled.
BEGIN;
CREATE FUNCTION farm_v2_terrace.interact_with_authorization_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_ambient text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $interaction$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_week IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_ambient IS NULL OR p_ambient !~ '^ambient-0[1-6]$'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/event','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 RETURN farm_v2_terrace.commit_native_event_interaction_v1(p_actor,p_request,p_team,p_week,p_layer,p_ambient);
END $interaction$;
REVOKE ALL ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text) TO farm_v2_runtime;
COMMIT;
