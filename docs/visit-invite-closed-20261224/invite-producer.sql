-- Existing inbox remains the only delivery authority. This private table authorizes a single exact Farm personal notice.
CREATE TABLE farm_v2_rank.visit_invite_intents_v1(
 sender uuid NOT NULL, recipient uuid NOT NULL, game_day date NOT NULL,
 source_key text NOT NULL, subject text NOT NULL, body text NOT NULL,
 message_id uuid UNIQUE, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(sender,recipient,game_day), CHECK(sender<>recipient));
ALTER TABLE farm_v2_rank.visit_invite_intents_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rank.visit_invite_intents_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_rank.authorize_visit_invite_notice(
 p_recipient uuid,p_key text,p_subject text,p_body text,p_attachments jsonb,p_retention text,p_available timestamptz,p_expires timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
 SELECT EXISTS(SELECT FROM farm_v2_rank.visit_invite_intents_v1 i CROSS JOIN farm_v2_rank.engagement_control g
 WHERE g.social_enabled AND g.intake_enabled AND g.go_live_at IS NOT NULL AND i.created_at>=g.go_live_at
 AND i.recipient=p_recipient AND i.source_key=p_key AND i.subject=p_subject AND i.body=p_body
 AND i.game_day=farm_v2_rank.engagement_day(statement_timestamp()) AND i.message_id IS NULL
 AND p_key='farm-v2:visit-invite:'||i.sender::text||':'||i.game_day::text
 AND p_attachments='[]'::jsonb AND p_retention='normal' AND p_available IS NULL AND p_expires IS NULL
 AND farm_v2_rank.eligible_social_pair(i.sender,i.recipient));
$f$;
REVOKE ALL ON FUNCTION farm_v2_rank.authorize_visit_invite_notice(uuid,text,text,text,jsonb,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION public.farm_v2_visit_invite_status_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
DECLARE cap int; used int; ready boolean;
BEGIN
 IF NOT public.farm_v2_identity_active(p_actor) OR NOT EXISTS(SELECT FROM core.users WHERE auth_user_id=p_actor AND status='active' AND deleted_at IS NULL)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_actor) THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 cap:=farm_v2_rank.friend_capacity_at(p_actor);
 IF cap IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT count(*) INTO used FROM farm_v2_rank.visit_invite_intents_v1 WHERE sender=p_actor AND game_day=farm_v2_rank.engagement_day(statement_timestamp()) AND message_id IS NOT NULL;
 SELECT social_enabled AND intake_enabled AND go_live_at IS NOT NULL AND statement_timestamp()>=go_live_at INTO STRICT ready FROM farm_v2_rank.engagement_control;
 RETURN jsonb_build_object('status','ready','enabled',ready,'invited',used,'limit',cap);
END $f$;
REVOKE ALL ON FUNCTION public.farm_v2_visit_invite_status_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.farm_v2_visit_invite_status_v1(uuid) TO farm_v2_runtime;
CREATE FUNCTION public.farm_v2_visit_invite_all_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
DECLARE s jsonb; d date; cap int; used int; n int:=0; r record; m uuid; title text:='仙友邀請來訪'; body text; sender_name text;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 d:=farm_v2_rank.engagement_day(statement_timestamp());
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2:visit-invite:'||p_actor::text||':'||d::text,0));
 s:=public.farm_v2_visit_invite_status_v1(p_actor);
 IF s->>'status'<>'ready' OR s->'enabled' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('status','closed'); END IF;
 cap:=(s->>'limit')::integer;used:=(s->>'invited')::integer;
 SELECT coalesce(nullif(btrim(display_name),''),'仙友') INTO STRICT sender_name FROM core.users WHERE auth_user_id=p_actor AND status='active' AND deleted_at IS NULL;
 body:='仙友「'||left(sender_name,80)||'」邀請你前往乾坤福田拜訪洞府。';
 FOR r IN
  SELECT CASE WHEN f.user_a_id=p_actor THEN f.user_b_id ELSE f.user_a_id END AS recipient
  FROM public.platform_friendships f WHERE f.status='active' AND f.blocked_by_user_id IS NULL AND p_actor IN(f.user_a_id,f.user_b_id)
    AND farm_v2_rank.eligible_social_pair(p_actor,CASE WHEN f.user_a_id=p_actor THEN f.user_b_id ELSE f.user_a_id END)
    AND EXISTS(SELECT FROM farm_v2_rank.participants x WHERE x.member_id=CASE WHEN f.user_a_id=p_actor THEN f.user_b_id ELSE f.user_a_id END)
    AND EXISTS(SELECT FROM core.users u WHERE u.auth_user_id=CASE WHEN f.user_a_id=p_actor THEN f.user_b_id ELSE f.user_a_id END AND u.status='active' AND u.deleted_at IS NULL)
    AND NOT EXISTS(SELECT FROM farm_v2_rank.visit_invite_intents_v1 x WHERE x.sender=p_actor AND x.game_day=d AND x.recipient=CASE WHEN f.user_a_id=p_actor THEN f.user_b_id ELSE f.user_a_id END)
    ORDER BY recipient LIMIT greatest(cap-used,0)
 LOOP
   IF NOT public.farm_v2_identity_active(r.recipient) THEN CONTINUE; END IF;
   INSERT INTO farm_v2_rank.visit_invite_intents_v1(sender,recipient,game_day,source_key,subject,body)
   VALUES(p_actor,r.recipient,d,'farm-v2:visit-invite:'||p_actor::text||':'||d::text,title,body);
   m:=core.inbox_enqueue(r.recipient,'farm_v2','farm-v2:visit-invite:'||p_actor::text||':'||d::text,'personal_notice',title,body,'[]'::jsonb,'normal',NULL,NULL);
   IF m IS NULL OR NOT farm_v2_rank.note_confirmed_visit_invite(p_actor,m) THEN RAISE EXCEPTION 'FARM_VISIT_INVITE_RECEIPT_UNCONFIRMED'; END IF;
   UPDATE farm_v2_rank.visit_invite_intents_v1 SET message_id=m WHERE sender=p_actor AND recipient=r.recipient AND game_day=d;
   n:=n+1;
 END LOOP;
 RETURN jsonb_build_object('status','complete','sent',n,'invited',used+n,'limit',cap);
END $f$;
REVOKE ALL ON FUNCTION public.farm_v2_visit_invite_all_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.farm_v2_visit_invite_all_v1(uuid) TO farm_v2_runtime;