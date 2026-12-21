-- Install only on the closed candidate after native sources and owner checks.
BEGIN;
DO $preflight$
DECLARE w regprocedure:=to_regprocedure('farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)');
 t regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)');
 c regprocedure:=to_regprocedure('farm_v2_terrace.lock_primary_core_paid_permit_v1(uuid,text,uuid)');
 owner_oid oid;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF w IS NULL OR t IS NULL OR c IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND NOT enabled)
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN (w,t,c) AND proowner<>owner_oid)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('farm_v2_runtime',t,'EXECUTE') OR has_function_privilege('farm_v2_runtime',c,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_MANUAL_GRANT_CLOSED_BASE_REQUIRED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $manual$
DECLARE receipt jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL
 OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/tap','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Verify the exact passed operation, including its OPEN Core row, before
 -- the canonical writer may return a receipt or acquire a mutation scope.
 PERFORM farm_v2_terrace.lock_primary_core_paid_permit_v1(p_actor,p_request,p_attempt);
 receipt:=farm_v2_terrace.commit_private_primary_tap_v1(p_actor,p_request,p_team,p_week,p_layer,p_slot,false);
 IF receipt->>'status'='ok' THEN
  -- Flush the verified source checks as the definer, after the tap receipt
  -- exists and before returning to the restricted runtime role at COMMIT.
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,
   farm_v2_terrace.native_primary_amplification_after_receipt,
   farm_v2_terrace.native_layer_clear_receipt_v1,
   farm_v2_terrace.native_mark_effects_verified_after_receipt,
   terrace_chest.native_chest_tap_source_at_commit IMMEDIATE;
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,
   farm_v2_terrace.native_primary_amplification_after_receipt,
   farm_v2_terrace.native_layer_clear_receipt_v1,
   farm_v2_terrace.native_mark_effects_verified_after_receipt,
   terrace_chest.native_chest_tap_source_at_commit DEFERRED;
 END IF;
 RETURN receipt;
END $manual$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)
 TO farm_v2_runtime;
COMMIT;
