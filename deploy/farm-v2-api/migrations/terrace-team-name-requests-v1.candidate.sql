-- Candidate only: authenticated tickets, not team creation or name approval.
BEGIN;
CREATE TABLE farm_v2_terrace.team_name_application_control_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false, qa_actor uuid
);
INSERT INTO farm_v2_terrace.team_name_application_control_v1 DEFAULT VALUES;
REVOKE ALL ON farm_v2_terrace.team_name_application_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.team_name_requests_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, request_id text NOT NULL,
 display_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','reviewed','rejected','expired')),
 reviewer_core_id uuid, reviewed_key text, reviewed_expires timestamptz, decided_at timestamptz,
 UNIQUE(actor_id,request_id)
);
ALTER TABLE farm_v2_terrace.team_name_requests_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.team_name_requests_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE UNIQUE INDEX terrace_one_open_name_ticket ON farm_v2_terrace.team_name_requests_v1(actor_id) WHERE decision IN ('pending','reviewed');

CREATE FUNCTION public.farm_team_name_application_v1(p_display text DEFAULT NULL,p_request text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE actor uuid:=auth.uid(); ticket farm_v2_terrace.team_name_requests_v1;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM core.users u WHERE u.auth_user_id=actor AND u.status='active' AND u.deleted_at IS NULL)
 THEN RETURN jsonb_build_object('status','forbidden'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_name_application_control_v1 c WHERE c.enabled OR c.qa_actor=actor)
 THEN RETURN jsonb_build_object('status','forbidden'); END IF;
 IF p_display IS NOT NULL OR p_request IS NOT NULL THEN
  IF p_display IS NULL OR btrim(p_display)='' OR p_display ~ '[[:cntrl:]]' OR octet_length(p_display)>512
   OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
  THEN RETURN jsonb_build_object('status','invalid'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/name-application/'||actor,0));
  SELECT * INTO ticket FROM farm_v2_terrace.team_name_requests_v1 t WHERE (t.actor_id,t.request_id)=(actor,p_request);
  IF FOUND AND ticket.display_name<>p_display THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF NOT FOUND THEN
   UPDATE farm_v2_terrace.team_name_requests_v1 SET decision='expired' WHERE actor_id=actor AND decision='reviewed' AND reviewed_expires<=clock_timestamp();
   IF EXISTS(SELECT FROM farm_v2_terrace.team_name_requests_v1 t WHERE t.actor_id=actor AND t.decision IN ('pending','reviewed'))
   THEN RETURN jsonb_build_object('status','conflict'); END IF;
   INSERT INTO farm_v2_terrace.team_name_requests_v1(actor_id,request_id,display_name) VALUES(actor,p_request,p_display) RETURNING * INTO ticket;
  END IF;
 ELSE
  SELECT * INTO ticket FROM farm_v2_terrace.team_name_requests_v1 t WHERE t.actor_id=actor ORDER BY created_at DESC,id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','none'); END IF;
 END IF;
 RETURN jsonb_build_object('status',CASE
  WHEN ticket.decision IN ('rejected','expired') OR (ticket.decision='reviewed' AND ticket.reviewed_expires<=clock_timestamp()) THEN 'rejected'
  WHEN ticket.decision='reviewed' AND EXISTS(SELECT FROM farm_v2_terrace.approved_team_name_v1 a WHERE (a.actor_id,a.display_name,a.name_key)=(actor,ticket.display_name,ticket.reviewed_key) AND a.expires_at= ticket.reviewed_expires AND a.expires_at>clock_timestamp()) THEN 'approved'
  ELSE 'pending' END,'name',ticket.display_name);
END $body$;

CREATE FUNCTION public.farm_team_name_review_v1(p_ticket uuid DEFAULT NULL,p_decision text DEFAULT NULL,p_key text DEFAULT NULL,p_expires timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE staff_auth uuid:=auth.uid(); staff_id uuid; ticket farm_v2_terrace.team_name_requests_v1;
BEGIN
 SELECT u.id INTO staff_id FROM core.users u JOIN platform.admin_operators o ON o.user_id::text=u.id::text
 WHERE u.auth_user_id=staff_auth AND u.status='active' AND u.deleted_at IS NULL AND o.status='active'
  AND EXISTS(SELECT FROM platform.admin_role_assignments a WHERE a.user_id=o.user_id AND a.revoked_at IS NULL
   AND a.assigned_at<=clock_timestamp() AND a.role IN ('ADMIN','SUPER_ADMIN'));
 IF staff_id IS NULL OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_name_application_control_v1 c WHERE c.enabled OR c.qa_actor IS NOT NULL) THEN RETURN jsonb_build_object('status','forbidden'); END IF;
 IF p_ticket IS NULL AND p_decision IS NULL AND p_key IS NULL AND p_expires IS NULL THEN
  RETURN jsonb_build_object('status','ok','requests',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM
   (SELECT id,actor_id,display_name,decision,reviewer_core_id,reviewed_key,reviewed_expires FROM farm_v2_terrace.team_name_requests_v1
     WHERE decision IN ('pending','reviewed') AND EXISTS(SELECT FROM farm_v2_terrace.team_name_application_control_v1 c WHERE c.enabled OR c.qa_actor=actor_id) ORDER BY created_at,id LIMIT 50) q),'[]'::jsonb));
 END IF;
 IF p_ticket IS NULL OR p_decision IS NULL OR p_decision NOT IN ('reviewed','rejected')
  OR (p_decision='reviewed' AND (p_key IS NULL OR btrim(p_key)='' OR p_key ~ '[[:cntrl:]]' OR octet_length(p_key)>512
    OR p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp()))
  OR (p_decision='rejected' AND (p_key IS NOT NULL OR p_expires IS NOT NULL))
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT * INTO ticket FROM farm_v2_terrace.team_name_requests_v1 WHERE id=p_ticket FOR UPDATE;
 IF NOT FOUND OR ticket.actor_id=staff_auth OR ticket.actor_id=staff_id OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_name_application_control_v1 c WHERE c.enabled OR c.qa_actor=ticket.actor_id) THEN RETURN jsonb_build_object('status','forbidden'); END IF;
 IF ticket.decision<>'pending' THEN RETURN jsonb_build_object('status','conflict'); END IF;
 UPDATE farm_v2_terrace.team_name_requests_v1 SET decision=p_decision,reviewer_core_id=staff_id,
  reviewed_key=p_key,reviewed_expires=p_expires,decided_at=clock_timestamp() WHERE id=p_ticket;
 RETURN jsonb_build_object('status',CASE WHEN p_decision='reviewed' THEN 'pending_publication' ELSE 'rejected' END,'ticketId',p_ticket);
END $body$;
REVOKE ALL ON FUNCTION public.farm_team_name_application_v1(text,text), public.farm_team_name_review_v1(uuid,text,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_team_name_application_v1(text,text), public.farm_team_name_review_v1(uuid,text,text,timestamptz) TO authenticated;
COMMIT;
