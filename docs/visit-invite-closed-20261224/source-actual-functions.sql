CREATE OR REPLACE FUNCTION public.farm_v2_note_rank_cave_visit(p_actor text, p_target text, p_farmer boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a uuid; t uuid; at_time timestamptz:=clock_timestamp(); own_event boolean:=false; reverse_event boolean;
BEGIN
 IF p_farmer IS NULL OR coalesce(p_actor,'') !~ '^[a-f0-9-]{36}$' OR coalesce(p_target,'') !~ '^[a-f0-9-]{36}$' THEN RETURN false; END IF;
 BEGIN a:=p_actor::uuid; t:=p_target::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 IF NOT (SELECT social_enabled FROM farm_v2_rank.engagement_control) THEN RETURN false; END IF;
 IF NOT farm_v2_rank.eligible_social_pair(a,t) THEN RETURN false; END IF;
 IF p_farmer THEN own_event:=farm_v2_rank.queue_engagement(a,'farmer_visit',NULL,at_time,t); END IF;
 reverse_event:=farm_v2_rank.queue_engagement(t,'active',NULL,at_time,a);
 RETURN own_event OR reverse_event;
END $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.note_verified_friend_accept(p_invite uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s record; earlier uuid; a boolean; b boolean;
BEGIN
 IF NOT (SELECT social_enabled FROM farm_v2_rank.engagement_control)
   OR to_regclass('public.platform_friend_invites') IS NULL THEN RETURN 0; END IF;
 SELECT sender_id,recipient_id,resolved_at INTO s FROM public.platform_friend_invites
 WHERE id=p_invite AND status='accepted' AND resolved_at IS NOT NULL;
 IF NOT FOUND OR NOT farm_v2_rank.eligible_social_pair(s.sender_id,s.recipient_id) THEN RETURN 0; END IF;
 SELECT f.id INTO earlier FROM public.platform_friend_invites f
 WHERE f.status='accepted' AND f.resolved_at IS NOT NULL
   AND ((f.sender_id=s.sender_id AND f.recipient_id=s.recipient_id) OR
        (f.sender_id=s.recipient_id AND f.recipient_id=s.sender_id))
 ORDER BY f.resolved_at,f.id LIMIT 1;
 IF earlier IS DISTINCT FROM p_invite THEN RETURN 0; END IF;
 a:=farm_v2_rank.queue_engagement(s.sender_id,'new',NULL,s.resolved_at,s.recipient_id);
 b:=farm_v2_rank.queue_engagement(s.recipient_id,'new',NULL,s.resolved_at,s.sender_id);
 RETURN a::integer+b::integer;
END $function$
;
CREATE OR REPLACE FUNCTION public.platform_friend_resolve_invite(p_actor_id uuid, p_invite_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_invite public.platform_friend_invites; v_a uuid; v_b uuid;
BEGIN
  SELECT * INTO v_invite FROM public.platform_friend_invites WHERE id=p_invite_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVITE_NOT_FOUND'; END IF;
  IF v_invite.status <> 'pending' THEN RAISE EXCEPTION 'INVITE_NOT_ALLOWED'; END IF;
  IF p_action='withdraw' THEN
    IF p_actor_id <> v_invite.sender_id THEN RAISE EXCEPTION 'INVITE_NOT_ALLOWED'; END IF;
    UPDATE public.platform_friend_invites SET status='withdrawn', resolved_at=now() WHERE id=v_invite.id;
  ELSIF p_action IN ('accept','reject') THEN
    IF p_actor_id <> v_invite.recipient_id THEN RAISE EXCEPTION 'INVITE_NOT_ALLOWED'; END IF;
    UPDATE public.platform_friend_invites SET status=p_action || 'ed', resolved_at=now() WHERE id=v_invite.id;
    IF p_action='accept' THEN
      v_a := least(v_invite.sender_id,v_invite.recipient_id); v_b := greatest(v_invite.sender_id,v_invite.recipient_id);
      INSERT INTO public.platform_friendships(user_a_id,user_b_id,status) VALUES(v_a,v_b,'active')
      ON CONFLICT(user_a_id,user_b_id) DO UPDATE SET status='active',blocked_by_user_id=NULL,updated_at=now();
    END IF;
  ELSE RAISE EXCEPTION 'INVITE_NOT_ALLOWED';
  END IF;
  RETURN jsonb_build_object('status','ok');
END; $function$
;
CREATE OR REPLACE FUNCTION farm_v2_rank.register_participant(p_member uuid, p_test boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO farm_v2_rank.participants(member_id,is_test) VALUES(p_member,p_test)
    ON CONFLICT (member_id) DO NOTHING;
  IF NOT EXISTS (SELECT FROM farm_v2_rank.participants WHERE member_id=p_member AND is_test=p_test) THEN
    RAISE EXCEPTION 'rank participant already classified differently' USING ERRCODE='23505';
  END IF;
END $function$
;
