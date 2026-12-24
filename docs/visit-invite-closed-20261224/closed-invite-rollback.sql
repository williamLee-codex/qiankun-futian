-- Before activation only. After any real message, retain all original receipts, disable and use separate rollback.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('core.inbox_enqueue(uuid,text,text,text,text,jsonb,text,timestamp with time zone,timestamp with time zone)'::regprocedure)) IS DISTINCT FROM '68a246d254754020dee06ad01429c2f3' THEN RAISE EXCEPTION 'FARM_INVITE_ROLLBACK_SOURCE_CHANGED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled OR practice_enabled OR intake_enabled OR go_live_at IS NOT NULL) OR EXISTS(SELECT FROM farm_v2_rank.visit_invite_intents_v1)
 THEN RAISE EXCEPTION 'FARM_INVITE_ROLLBACK_HAS_HISTORY'; END IF;
END $guard$;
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
 OR (p_source='farm_v2' AND p_kind<>'cycle_reward' AND (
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
DROP FUNCTION public.farm_v2_visit_invite_all_v1(uuid);
DROP FUNCTION public.farm_v2_visit_invite_status_v1(uuid);
DROP FUNCTION farm_v2_rank.authorize_visit_invite_notice(uuid,text,text,text,jsonb,text,timestamptz,timestamptz);
DROP TABLE farm_v2_rank.visit_invite_intents_v1;
COMMIT;
