CREATE OR REPLACE FUNCTION farm_v2_rank.note_confirmed_visit_invite(p_sender uuid, p_message uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE m record;
BEGIN
 IF NOT(SELECT social_enabled FROM farm_v2_rank.engagement_control)
  OR to_regclass('core.mail_messages') IS NULL OR to_regclass('core.users') IS NULL
  OR to_regclass('platform.notifications') IS NULL THEN RETURN false; END IF;
 -- Existing inbox schema stores message availability in platform.notifications.
 -- A future scoped Farm personal-notice producer may provide this receipt; the
 -- current cycle-reward-only Farm producer must not be repurposed as an invite.
 SELECT u.auth_user_id,greatest(n.created_at,n.available_at) AS created_at INTO m FROM core.mail_messages e
 JOIN core.users u ON u.id=e.recipient_core_id JOIN platform.notifications n ON n.id=e.notification_id AND n.user_id=u.id
 WHERE e.notification_id=p_message AND e.source='farm_v2' AND e.kind='personal_notice'
   AND n.notification_type='inbox.personal_notice' AND n.source_domain='core_inbox'
   AND n.status IN ('available','read','archived') AND n.available_at<=clock_timestamp()
   AND u.status='active' AND e.source_key='farm-v2:visit-invite:'||p_sender::text||':'||
      farm_v2_rank.engagement_day(greatest(n.created_at,n.available_at))::text;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN farm_v2_rank.queue_engagement(p_sender,'invite',NULL,m.created_at,m.auth_user_id);
END $function$
;