-- Manual moderation through the existing trusted database operator console only.
-- Inputs are reviewed by an active ADMIN/SUPER_ADMIN under the approved multilingual policy.
-- The reviewed canonical key is a moderator decision, never a player or transport value.
BEGIN;
CREATE FUNCTION farm_v2_terrace.approve_team_name_manually_v1(
 p_reviewer uuid,p_actor uuid,p_display text,p_reviewed_key text,p_expires timestamptz,p_review_id uuid,p_staff_attestation text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $review$
DECLARE staff_roles jsonb; review_time timestamptz:=clock_timestamp();
BEGIN
 IF session_user<>'postgres' OR current_user<>'postgres' THEN RETURN false; END IF;
 IF p_reviewer IS NULL OR p_actor IS NULL OR p_review_id IS NULL OR p_display IS NULL
  OR p_reviewed_key IS NULL OR p_expires IS NULL OR p_staff_attestation IS NULL
  OR p_staff_attestation !~ '^[A-Za-z0-9._:-]{1,120}$' OR btrim(p_display)='' OR btrim(p_reviewed_key)=''
  OR p_display ~ '[[:cntrl:]]' OR p_reviewed_key ~ '[[:cntrl:]]'
  OR NOT isfinite(p_expires) OR p_expires<=review_time THEN RETURN false; END IF;
 SELECT jsonb_agg(DISTINCT a.role) INTO staff_roles
 FROM platform.admin_operators o JOIN platform.admin_role_assignments a ON a.user_id=o.user_id
 JOIN core.users u ON u.id::text=o.user_id::text OR u.auth_user_id::text=o.user_id::text
 WHERE o.user_id::text=p_reviewer::text AND o.status='active' AND a.revoked_at IS NULL
 AND a.assigned_at<=review_time AND a.role IN ('ADMIN','SUPER_ADMIN')
 AND u.status='active' AND u.deleted_at IS NULL AND u.auth_user_id IS NOT NULL
 AND p_actor<>u.auth_user_id AND p_actor<>u.id;
 IF staff_roles IS NULL OR NOT EXISTS(
  SELECT FROM core.users u WHERE u.auth_user_id=p_actor AND u.status='active' AND u.deleted_at IS NULL
 ) THEN RETURN false; END IF;
 -- Same review ID cannot silently authorize another name or extend an approval.
 INSERT INTO platform.admin_audit_logs
  (id,actor_id,actor_roles,action,target_type,target_id,result,occurred_at,metadata,correlation_id,request_id,source,created_at)
 VALUES ('terrace-team-name:'||p_review_id,session_user::text,'[]'::jsonb,'admin.farm.team_name.approve',
   'farm_terrace_team_name',p_actor::text,'succeeded',review_time,jsonb_build_object('expiresAt',p_expires,'databaseOperator',session_user::text,'moderatorId',p_reviewer::text,
   'moderatorRoleVerified',true,'moderatorRoles',staff_roles,'attestationMethod','out_of_band_human_review','attestationRef',p_staff_attestation),
   p_review_id::text,p_review_id::text,'admin-console',review_time)
 ON CONFLICT(id) DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO farm_v2_terrace.approved_team_name_v1(actor_id,display_name,name_key,expires_at)
 VALUES(p_actor,p_display,p_reviewed_key,p_expires)
 ON CONFLICT(actor_id,display_name) DO UPDATE SET name_key=excluded.name_key,expires_at=excluded.expires_at;
 RETURN true;
END $review$;
REVOKE ALL ON FUNCTION farm_v2_terrace.approve_team_name_manually_v1(uuid,uuid,text,text,timestamptz,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
