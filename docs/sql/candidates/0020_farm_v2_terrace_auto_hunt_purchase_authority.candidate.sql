-- Authenticated purchase wrapper for the permanent 49-crystal product.
-- Runtime cannot call raw spend or the owner-only product transaction directly.
BEGIN;
DO $gate$
BEGIN
 IF to_regprocedure('farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_run_control_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_AUTO_PURCHASE_AUTHORITY_REQUIRED'; END IF;
END $gate$;
CREATE FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(p_actor uuid,p_attempt uuid,p_request text)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $buy$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a
 WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
 (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/auto-hunt/purchase','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 RETURN farm_v2_terrace.purchase_auto_hunt_entitlement_v1(p_actor);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.purchase_auto_hunt_with_attempt_v1(uuid,uuid,text) TO farm_v2_runtime;
COMMIT;
