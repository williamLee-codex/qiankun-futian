-- Candidate only. Uses the already-installed private manual approval function.
BEGIN;
CREATE FUNCTION farm_v2_terrace.publish_reviewed_team_name_ticket_v1(p_ticket uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $publish$
DECLARE t farm_v2_terrace.team_name_requests_v1; staff_auth uuid; prior farm_v2_terrace.approved_team_name_v1;
BEGIN
 IF session_user<>'postgres' OR current_user<>'postgres' OR p_ticket IS NULL THEN RETURN 'forbidden'; END IF;
 SELECT * INTO t FROM farm_v2_terrace.team_name_requests_v1 WHERE id=p_ticket FOR UPDATE;
 IF NOT FOUND OR t.decision<>'reviewed' OR t.decided_at IS NULL OR t.decided_at>clock_timestamp()
  OR t.reviewed_key IS NULL OR btrim(t.reviewed_key)='' OR t.reviewed_key ~ '[[:cntrl:]]'
  OR t.reviewed_expires IS NULL OR NOT isfinite(t.reviewed_expires) OR t.reviewed_expires<=clock_timestamp()
 THEN RETURN 'not_publishable'; END IF;
 SELECT u.auth_user_id INTO staff_auth FROM core.users u JOIN platform.admin_operators o ON o.user_id::text=u.id::text
 WHERE u.id=t.reviewer_core_id AND u.status='active' AND u.deleted_at IS NULL AND o.status='active'
  AND EXISTS (SELECT FROM platform.admin_role_assignments a WHERE a.user_id=o.user_id AND a.revoked_at IS NULL
    AND a.assigned_at<=t.decided_at AND a.role IN ('ADMIN','SUPER_ADMIN'));
 IF staff_auth IS NULL OR staff_auth=t.actor_id OR t.reviewer_core_id=t.actor_id OR NOT EXISTS(
  SELECT FROM core.users u WHERE u.auth_user_id=t.actor_id AND u.status='active' AND u.deleted_at IS NULL
 ) THEN RETURN 'forbidden'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_name_application_control_v1 c WHERE c.enabled OR c.qa_actor=t.actor_id) THEN RETURN 'forbidden'; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE i.name_key=t.reviewed_key)
 THEN RETURN 'spent_or_taken'; END IF;
 SELECT * INTO prior FROM farm_v2_terrace.approved_team_name_v1 a WHERE (a.actor_id,a.display_name)=(t.actor_id,t.display_name);
 IF FOUND THEN
  IF prior.name_key=t.reviewed_key AND prior.expires_at=t.reviewed_expires THEN RETURN 'already_published'; END IF;
  IF prior.expires_at>clock_timestamp() THEN RETURN 'existing_approval_conflict'; END IF;
 END IF;
 IF NOT farm_v2_terrace.approve_team_name_manually_v1(t.reviewer_core_id,t.actor_id,t.display_name,t.reviewed_key,
    t.reviewed_expires,t.id,'terrace-name-ticket:'||t.id::text) THEN RETURN 'not_publishable'; END IF;
 RETURN 'published';
END $publish$;
REVOKE ALL ON FUNCTION farm_v2_terrace.publish_reviewed_team_name_ticket_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
