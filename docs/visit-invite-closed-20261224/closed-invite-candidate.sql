-- Candidate only: production shared inbox authorization expansion requires explicit approval.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('core.inbox_enqueue(uuid,text,text,text,text,jsonb,text,timestamp with time zone,timestamp with time zone)'::regprocedure)) IS DISTINCT FROM '09d908b83f77d7674ceec2c3c86c6c3c'
 OR md5(pg_get_functiondef('farm_v2_rank.note_confirmed_visit_invite(uuid,uuid)'::regprocedure)) IS DISTINCT FROM '76c5d8f1bb0c78febd3985cd33ac6289' THEN RAISE EXCEPTION 'FARM_INVITE_SOURCE_CHANGED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled OR practice_enabled OR intake_enabled OR go_live_at IS NOT NULL) OR to_regclass('farm_v2_rank.visit_invite_intents_v1') IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_INVITE_NOT_CLOSED'; END IF;
END $guard$;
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
CREATE OR REPLACE FUNCTION core.inbox_enqueue(p_recipient uuid, p_source text, p_source_key text, p_kind text, p_subject text, p_body text, p_attachments jsonb, p_retention text DEFAULT 'normal'::text, p_available_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE recipient uuid; existing_record core.mail_messages%ROWTYPE; n uuid; item jsonb; a core.mail_asset_catalog%ROWTYPE;
 normalized jsonb; fingerprint jsonb; effective_at timestamptz:=coalesce(p_available_at,statement_timestamp());
BEGIN
 IF p_recipient IS NULL OR p_source IS NULL OR p_source NOT IN ('farm_v2','admin')
 OR p_source_key IS NULL OR char_length(p_source_key)>180 OR btrim(p_source_key)='' OR p_source_key<>btrim(p_source_key)
 OR p_kind IS NULL OR p_kind NOT IN ('system_notice','cycle_reward','event_reward','ranking_reward','achievement_reward','official_gift','compensation','personal_notice')
 OR (p_source='farm_v2' AND p_kind<>'cycle_reward'
 AND NOT (p_kind='personal_notice' AND farm_v2_rank.authorize_visit_invite_notice(p_recipient,p_source_key,p_subject,p_body,p_attachments,p_retention,p_available_at,p_expires_at))
 AND (
  p_kind NOT IN ('ranking_reward','achievement_reward')
  OR NOT (farm_v2_rank.authorize_reward_mail(p_recipient,p_source_key,p_kind,p_subject,p_body,p_attachments,p_retention,p_available_at,p_expires_at) OR platform.authorize_farm_first_purchase_mail_v1(p_recipient,p_source_key,p_kind,p_subject,p_body,p_attachments,p_retention,p_available_at,p_expires_at))))
 OR p_subject IS NULL OR btrim(p_subject)='' OR char_length(p_subject)>160
 OR p_body IS NULL OR btrim(p_body)='' OR char_length(p_body)>8000
 OR p_retention IS NULL OR p_retention NOT IN ('normal','transaction')
 OR (p_available_at IS NOT NULL AND NOT isfinite(p_available_at))
 OR (p_expires_at IS NOT NULL AND (NOT isfinite(p_expires_at) OR p_expires_at<=effective_at))
 OR jsonb_typeof(p_attachments) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'INBOX_INVALID_MESSAGE' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_attachments)>10 THEN RAISE EXCEPTION 'INBOX_ATTACHMENT_LIMIT' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO recipient FROM core.users u WHERE u.auth_user_id=p_recipient AND u.status='active';
 IF recipient IS NULL THEN RAISE EXCEPTION 'INBOX_UNKNOWN_RECIPIENT' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_attachments) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT (item ?& ARRAY['assetKey','quantity'])
  OR (SELECT count(*) FROM jsonb_object_keys(item))<>2
  OR jsonb_typeof(item->'assetKey') IS DISTINCT FROM 'string'
  OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
  OR (item->>'quantity') !~ '^[1-9][0-9]{0,8}$'
  THEN RAISE EXCEPTION 'INBOX_INVALID_ATTACHMENT' USING ERRCODE='22023'; END IF;
  SELECT * INTO a FROM core.mail_asset_catalog x WHERE x.asset_key=item->>'assetKey' AND x.allowed_source=p_source;
  IF NOT FOUND OR (item->>'quantity')::integer>a.max_quantity OR (item->>'assetKey'='farm_v2.first_purchase_bundle_v1' AND (p_source IS DISTINCT FROM 'farm_v2' OR NOT platform.authorize_farm_first_purchase_mail_v1(p_recipient,p_source_key,p_kind,p_subject,p_body,p_attachments,p_retention,p_available_at,p_expires_at)))
   OR (item->>'assetKey'='farm_v2.rank_reward_bundle_v1' AND (p_source IS DISTINCT FROM 'farm_v2' OR p_kind NOT IN ('ranking_reward','achievement_reward'))) THEN RAISE EXCEPTION 'INBOX_ATTACHMENT_NOT_AUTHORIZED' USING ERRCODE='22023'; END IF;
 END LOOP;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'assetKey'),'[]'::jsonb) INTO normalized FROM jsonb_array_elements(p_attachments) x;
 IF (SELECT count(DISTINCT (x->>'assetKey')) FROM jsonb_array_elements(normalized) x)<>jsonb_array_length(normalized)
 THEN RAISE EXCEPTION 'INBOX_DUPLICATE_ATTACHMENT_KEY' USING ERRCODE='22023'; END IF;
 fingerprint:=jsonb_build_object('sha256',encode(sha256(convert_to(jsonb_build_object('kind',p_kind,'subject',btrim(p_subject),'body',p_body,'attachments',normalized,
    'retention',p_retention,'available',extract(epoch FROM p_available_at),'expires',extract(epoch FROM p_expires_at))::text,'UTF8')),'hex'));
 -- All senders, including background retries, share the same narrow event lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('core.inbox.enqueue:'||recipient::text||':'||p_source||':'||p_source_key,0));
 SELECT * INTO existing_record FROM core.mail_messages m WHERE m.recipient_core_id=recipient AND m.source=p_source AND m.source_key=p_source_key;
 IF FOUND THEN
  IF existing_record.signature IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'INBOX_EVENT_PAYLOAD_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN existing_record.notification_id;
 END IF;
 INSERT INTO platform.notifications(user_id,notification_type,source_domain,title,message,status,available_at,expires_at)
 VALUES(recipient,'inbox.'||p_kind,'core_inbox',btrim(p_subject),p_body,'available',effective_at,p_expires_at)
 RETURNING id INTO n;
 INSERT INTO core.mail_messages(notification_id,recipient_core_id,source,source_key,kind,retention,signature)
 VALUES(n,recipient,p_source,p_source_key,p_kind,p_retention,fingerprint);
 INSERT INTO core.mail_attachments(message_id,asset_key,quantity)
 SELECT n,x->>'assetKey',(x->>'quantity')::integer FROM jsonb_array_elements(normalized) x;
 RETURN n;
END $function$
;
COMMIT;
