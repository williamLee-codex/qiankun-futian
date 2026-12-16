-- Farm V2 exact native Chaos mailbox migration rehearsal. Always rolls back.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $scope$
BEGIN
 IF current_setting('neon.project_id',true) IS DISTINCT FROM 'cool-heart-51218275'
 OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-billowing-star-bi0jjh9p'
 OR current_database() <> 'neondb' OR current_user <> 'neondb_owner' THEN
   RAISE EXCEPTION 'FARM_CHAOS_DESIGNATED_NEON_TEST_ONLY';
 END IF;
 IF to_regclass('platform.notifications') IS NOT NULL OR to_regclass('core.mail_messages') IS NOT NULL
 OR to_regprocedure('public.inbox_action(text,uuid)') IS NOT NULL
 OR to_regclass('farm_v2_rewards.chaos_crystal_config') IS NOT NULL
 OR to_regclass('farm_v2_rewards.ordinary_chaos_inbox_config') IS NOT NULL THEN
   RAISE EXCEPTION 'FARM_CHAOS_REHEARSAL_REQUIRES_ABSENT_MAIL_BASELINE';
 END IF;
END $scope$;

CREATE TABLE IF NOT EXISTS platform.notifications (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  subject_id uuid,
  notification_type text NOT NULL,
  source_domain text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  action_reference text,
  priority text NOT NULL DEFAULT 'normal',
  status text NOT NULL DEFAULT 'pending',
  scheduled_at timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  archived_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES core.users(id) ON DELETE RESTRICT,
  CONSTRAINT notifications_subject_id_fkey
    FOREIGN KEY (subject_id) REFERENCES core.subjects(id) ON DELETE SET NULL,
  CONSTRAINT notifications_notification_type_check
    CHECK (notification_type ~ '^[a-z][a-z0-9_.:-]*$'),
  CONSTRAINT notifications_source_domain_check
    CHECK (source_domain ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT notifications_title_check
    CHECK (btrim(title) <> ''),
  CONSTRAINT notifications_message_check
    CHECK (btrim(message) <> ''),
  CONSTRAINT notifications_action_reference_check
    CHECK (
      action_reference IS NULL
      OR (
        btrim(action_reference) <> ''
        AND action_reference !~* '(secret|token|api[_-]?key|birth|dream|face|palm|wallet[_-]?ledger)'
      )
    ),
  CONSTRAINT notifications_priority_check
    CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  CONSTRAINT notifications_status_check
    CHECK (status IN ('pending', 'scheduled', 'available', 'read', 'archived', 'expired', 'cancelled')),
  CONSTRAINT notifications_expiry_check
    CHECK (expires_at IS NULL OR expires_at > available_at),
  CONSTRAINT notifications_scheduled_check
    CHECK (scheduled_at IS NULL OR scheduled_at <= available_at),
  CONSTRAINT notifications_read_status_check
    CHECK (read_at IS NULL OR status IN ('read', 'archived')),
  CONSTRAINT notifications_archive_delete_order_check
    CHECK (
      deleted_at IS NULL
      OR archived_at IS NULL
      OR deleted_at >= archived_at
    )
);

COMMENT ON TABLE platform.notifications IS
'Notification aggregate root for in-platform notification state, availability, read state, and archival state.';
COMMENT ON COLUMN platform.notifications.id IS
'Notification UUID.';
COMMENT ON COLUMN platform.notifications.user_id IS
'Core User reference for the notification recipient.';
COMMENT ON COLUMN platform.notifications.subject_id IS
'Optional Core Subject reference. Subject deletion clears this reference only.';
COMMENT ON COLUMN platform.notifications.notification_type IS
'Structured notification type key.';
COMMENT ON COLUMN platform.notifications.source_domain IS
'Structured domain key that requested or produced the notification.';
COMMENT ON COLUMN platform.notifications.title IS
'Notification title. This must not contain raw highly sensitive resource payloads.';
COMMENT ON COLUMN platform.notifications.message IS
'Notification message summary. This must not contain raw highly sensitive resource payloads.';
COMMENT ON COLUMN platform.notifications.action_reference IS
'Optional safe action reference. This must not store credentials, session values, or sensitive raw payload references.';
COMMENT ON COLUMN platform.notifications.priority IS
'Notification priority. Allowed values are low, normal, high, and critical.';
COMMENT ON COLUMN platform.notifications.status IS
'Notification lifecycle status. Allowed values are pending, scheduled, available, read, archived, expired, and cancelled.';
COMMENT ON COLUMN platform.notifications.scheduled_at IS
'Optional timestamp when the notification was scheduled.';
COMMENT ON COLUMN platform.notifications.available_at IS
'Timestamp when the notification becomes available to the user.';
COMMENT ON COLUMN platform.notifications.read_at IS
'Optional timestamp when the user read the notification.';
COMMENT ON COLUMN platform.notifications.archived_at IS
'Optional timestamp when the notification was archived.';
COMMENT ON COLUMN platform.notifications.expires_at IS
'Optional timestamp when the notification expires.';
COMMENT ON COLUMN platform.notifications.created_at IS
'Timestamp when the Notification record was created.';
COMMENT ON COLUMN platform.notifications.updated_at IS
'Timestamp when the Notification record was last updated.';
COMMENT ON COLUMN platform.notifications.deleted_at IS
'Timestamp when the Notification record was soft deleted.';

CREATE INDEX IF NOT EXISTS notifications_user_id_idx
  ON platform.notifications (user_id);

CREATE INDEX IF NOT EXISTS notifications_subject_id_idx
  ON platform.notifications (subject_id);

CREATE INDEX IF NOT EXISTS notifications_notification_type_idx
  ON platform.notifications (notification_type);

CREATE INDEX IF NOT EXISTS notifications_status_idx
  ON platform.notifications (status);

CREATE INDEX IF NOT EXISTS notifications_available_at_idx
  ON platform.notifications (available_at);

CREATE INDEX IF NOT EXISTS notifications_read_at_idx
  ON platform.notifications (read_at);

CREATE INDEX IF NOT EXISTS notifications_user_status_available_at_idx
  ON platform.notifications (user_id, status, available_at DESC);



CREATE TRIGGER trg_notifications_set_updated_at
  BEFORE UPDATE ON platform.notifications
  FOR EACH ROW
  EXECUTE FUNCTION system.set_updated_at();

ALTER TABLE platform.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform.notifications FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Add inbox-specific receipts to the existing notification aggregate. Do not widen its grants.
DO $verify$
BEGIN
 IF to_regclass('platform.notifications') IS NULL
 OR NOT COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('platform.notifications')),false)
 OR has_table_privilege('anon','platform.notifications','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','platform.notifications','SELECT,INSERT,UPDATE,DELETE') THEN
   RAISE EXCEPTION 'CORE_INBOX_REQUIRES_PRIVATE_NOTIFICATION_AGGREGATE';
 END IF;
END $verify$;

CREATE TABLE core.mail_messages (
 notification_id uuid PRIMARY KEY REFERENCES platform.notifications(id) ON DELETE RESTRICT,
 recipient_core_id uuid NOT NULL REFERENCES core.users(id) ON DELETE RESTRICT,
 source text NOT NULL CHECK (source IN ('farm_v2','admin')),
 source_key text NOT NULL CHECK (char_length(source_key) BETWEEN 1 AND 180),
 kind text NOT NULL CHECK (kind IN ('system_notice','cycle_reward','event_reward','ranking_reward','achievement_reward','official_gift','compensation','personal_notice')),
 retention text NOT NULL CHECK (retention IN ('normal','transaction')),
 signature jsonb NOT NULL CHECK (jsonb_typeof(signature)='object'),
 content_cleared_at timestamptz,
 UNIQUE (recipient_core_id,source,source_key)
);
CREATE TABLE core.mail_asset_catalog (
 asset_key text PRIMARY KEY,
 provider text NOT NULL CHECK (provider IN ('farm_v2')),
 allowed_source text NOT NULL CHECK (allowed_source IN ('farm_v2','admin')),
 max_quantity integer NOT NULL CHECK (max_quantity>0),
 name text NOT NULL,
 icon_path text NOT NULL CHECK (icon_path LIKE '/farm-v2/images/farm/%')
);
INSERT INTO core.mail_asset_catalog(asset_key,provider,allowed_source,max_quantity,name,icon_path) VALUES
 ('farm_v2.chaos_seed','farm_v2','farm_v2',3,'混沌種子','/farm-v2/images/farm/items/seeds/seed-6.png'),
 ('farm_v2.random_earth_pot','farm_v2','farm_v2',3,'隨機地級盆栽符','/farm-v2/images/farm/items/random-earth-pot.png');

CREATE TABLE core.mail_attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 message_id uuid NOT NULL REFERENCES core.mail_messages(notification_id) ON DELETE RESTRICT,
 asset_key text NOT NULL REFERENCES core.mail_asset_catalog(asset_key) ON DELETE RESTRICT,
 quantity integer NOT NULL CHECK (quantity>0),
 claimed_at timestamptz,
 UNIQUE (message_id,asset_key)
);
CREATE TABLE core.mail_claim_failures (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 attachment_id uuid NOT NULL REFERENCES core.mail_attachments(id) ON DELETE RESTRICT,
 attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 failure_state text NOT NULL CHECK (char_length(failure_state)=5)
);
CREATE INDEX mail_claim_failures_attachment_idx ON core.mail_claim_failures(attachment_id,attempted_at DESC);

ALTER TABLE core.mail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.mail_asset_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.mail_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.mail_claim_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE core.mail_messages,core.mail_asset_catalog,core.mail_attachments,core.mail_claim_failures
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- The private producer contract uses the verified Auth user ID and an idempotent source event.
-- Internal, narrowly scoped SECURITY DEFINER producers call this as owner; browser roles cannot.
CREATE FUNCTION core.inbox_enqueue(p_recipient uuid,p_source text,p_source_key text,p_kind text,
 p_subject text,p_body text,p_attachments jsonb,p_retention text DEFAULT 'normal',
 p_available_at timestamptz DEFAULT NULL,p_expires_at timestamptz DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $enqueue$
DECLARE recipient uuid; existing_record core.mail_messages%ROWTYPE; n uuid; item jsonb; a core.mail_asset_catalog%ROWTYPE;
 normalized jsonb; fingerprint jsonb; effective_at timestamptz:=coalesce(p_available_at,statement_timestamp());
BEGIN
 IF p_recipient IS NULL OR p_source IS NULL OR p_source NOT IN ('farm_v2','admin')
 OR p_source_key IS NULL OR char_length(p_source_key)>180 OR btrim(p_source_key)='' OR p_source_key<>btrim(p_source_key)
 OR p_kind IS NULL OR p_kind NOT IN ('system_notice','cycle_reward','event_reward','ranking_reward','achievement_reward','official_gift','compensation','personal_notice')
 OR (p_source='farm_v2' AND p_kind<>'cycle_reward')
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
  IF NOT FOUND OR (item->>'quantity')::integer>a.max_quantity THEN RAISE EXCEPTION 'INBOX_ATTACHMENT_NOT_AUTHORIZED' USING ERRCODE='22023'; END IF;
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
END $enqueue$;

CREATE FUNCTION core.inbox_attachment_open(p_message uuid,p_asset_key text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.claimed_at IS NULL FROM core.mail_attachments a WHERE a.message_id=p_message AND a.asset_key=p_asset_key
$$;
CREATE FUNCTION core.inbox_attachment_message(p_attachment uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.message_id FROM core.mail_attachments a WHERE a.id=p_attachment
$$;

-- Old or explicitly expired notices are hidden. Earned, unclaimed rewards never expire.
-- After the last claim, rewards remain in history for 30 days even if issuance had a schedule.
CREATE FUNCTION core.inbox_feed(p_owner uuid,p_now timestamptz)
RETURNS TABLE(id uuid,kind text,subject text,body text,shown_at timestamptz,read_at timestamptz,has_open boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT n.id,m.kind,n.title,n.message,n.available_at,n.read_at,b.open
 FROM core.mail_messages m
 JOIN platform.notifications n ON n.id=m.notification_id AND n.user_id=m.recipient_core_id
 CROSS JOIN LATERAL (SELECT coalesce(bool_or(a.claimed_at IS NULL),false) AS open,
   count(*) AS quantity,max(a.claimed_at) AS last_claim FROM core.mail_attachments a WHERE a.message_id=n.id) b
 WHERE m.recipient_core_id=p_owner AND n.deleted_at IS NULL AND n.available_at<=p_now
 AND (b.open OR (b.quantity>0 AND b.last_claim>p_now-interval '30 days')
   OR (b.quantity=0 AND (n.expires_at IS NULL OR n.expires_at>p_now)
      AND n.available_at > p_now-CASE WHEN m.retention='transaction' THEN interval '180 days' ELSE interval '30 days' END))
$$;

CREATE FUNCTION core.inbox_attachment_payload(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'assetKey',a.asset_key,'quantity',a.quantity,
   'name',c.name,'iconPath',c.icon_path,'claimedAt',a.claimed_at) ORDER BY a.asset_key),'[]'::jsonb)
 FROM core.mail_attachments a JOIN core.mail_asset_catalog c ON c.asset_key=a.asset_key WHERE a.message_id=p_id
$$;

CREATE FUNCTION public.inbox_read(p_view text DEFAULT 'all',p_id uuid DEFAULT NULL,p_before text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE actor uuid; at_time timestamptz:=statement_timestamp(); pending bigint; item jsonb; payload jsonb;
 cut_time timestamptz; cut_id uuid; cursor_data jsonb; scroll text; f record;
BEGIN
 SELECT u.id INTO actor FROM core.users u WHERE u.auth_user_id=auth.uid() AND u.status='active';
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_view IS NULL OR p_view NOT IN('all','unread','unclaimed','summary') THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT count(*) INTO pending FROM core.inbox_feed(actor,at_time) rowdata WHERE rowdata.read_at IS NULL OR rowdata.has_open;
 IF p_view='summary' THEN RETURN jsonb_build_object('pendingCount',pending); END IF;
 IF p_id IS NOT NULL THEN
  SELECT jsonb_build_object('id',f1.id,'type',f1.kind,'subject',f1.subject,'body',f1.body,
    'createdAt',f1.shown_at,'readAt',f1.read_at,'attachments',core.inbox_attachment_payload(f1.id))
  INTO item FROM core.inbox_feed(actor,at_time) f1 WHERE f1.id=p_id;
  RETURN jsonb_build_object('item',item);
 END IF;
 IF p_before IS NOT NULL THEN
  IF char_length(p_before)>256 THEN RETURN jsonb_build_object('status','invalid_cursor'); END IF;
  BEGIN
   cursor_data:=p_before::jsonb;
   cut_time:=(cursor_data->>'time')::timestamptz;
   cut_id:=(cursor_data->>'id')::uuid;
   IF cut_time IS NULL OR cut_id IS NULL OR NOT isfinite(cut_time) THEN RETURN jsonb_build_object('status','invalid_cursor'); END IF;
  EXCEPTION WHEN data_exception THEN RETURN jsonb_build_object('status','invalid_cursor');
  END;
 END IF;
 payload:='[]';
 FOR f IN SELECT f1.* FROM core.inbox_feed(actor,at_time) f1
   WHERE (p_view='all' OR p_view='unread' AND f1.read_at IS NULL OR p_view='unclaimed' AND f1.has_open)
    AND (cut_time IS NULL OR (f1.shown_at,f1.id)<(cut_time,cut_id))
    ORDER BY f1.shown_at DESC,f1.id DESC LIMIT 31 LOOP
  IF jsonb_array_length(payload)=30 THEN
    scroll:=jsonb_build_object('time',cut_time,'id',cut_id)::text; EXIT;
  END IF;
  payload:=payload||jsonb_build_array(jsonb_build_object('id',f.id,'type',f.kind,'subject',f.subject,
   'createdAt',f.shown_at,'readAt',f.read_at,'attachments',core.inbox_attachment_payload(f.id)));
  cut_time:=f.shown_at; cut_id:=f.id;
 END LOOP;
 RETURN jsonb_build_object('pendingCount',pending,'items',payload,'nextCursor',scroll);
END $read$;

CREATE FUNCTION public.inbox_action(p_action text,p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $action$
DECLARE actor uuid; auth_actor uuid:=auth.uid(); at_time timestamptz:=statement_timestamp(); pending bigint;
 f record; a record; ok int:=0; failures int:=0; status text:='ok';
BEGIN
 SELECT u.id INTO actor FROM core.users u WHERE u.auth_user_id=auth_actor AND u.status='active';
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_action IS NULL OR p_action NOT IN ('read','read_all','claim','claim_all','delete')
 OR (p_action IN ('read','claim','delete')) IS DISTINCT FROM (p_id IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 -- This narrow per-owner ordering prevents a client bulk/single/delete race.
 PERFORM pg_advisory_xact_lock(hashtextextended('core.inbox.member:'||actor::text,0));
 IF p_id IS NOT NULL THEN
  SELECT * INTO f FROM core.inbox_feed(actor,at_time) e WHERE e.id=p_id;
  IF NOT FOUND THEN status:='not_found'; END IF;
 END IF;
 IF status='ok' AND p_action IN('read','read_all') THEN
  UPDATE platform.notifications n SET read_at=at_time,status='read'
  FROM core.inbox_feed(actor,at_time) t
  WHERE n.id=t.id AND n.read_at IS NULL AND (p_id IS NULL OR n.id=p_id);
  status:='read';
 ELSIF status='ok' AND p_action='delete' THEN
  IF f.has_open THEN status:='attachment_unclaimed';
  ELSIF f.read_at IS NULL THEN status:='read_required';
  ELSE
   UPDATE platform.notifications SET deleted_at=at_time WHERE id=p_id AND user_id=actor;
   status:='deleted';
  END IF;
 ELSIF status='ok' AND p_action IN('claim','claim_all') THEN
  FOR a IN SELECT at.id,at.asset_key,at.quantity,at.message_id,c.provider
    FROM core.inbox_feed(actor,at_time) e JOIN core.mail_attachments at ON at.message_id=e.id
    JOIN core.mail_asset_catalog c ON c.asset_key=at.asset_key
   WHERE at.claimed_at IS NULL AND (p_id IS NULL OR at.message_id=p_id)
   ORDER BY e.shown_at,at.message_id,at.asset_key FOR UPDATE OF at LOOP
   BEGIN
    -- An adapter must commit or abort in this transaction (never via network calls).
    -- Apply the grant BEFORE marking claimed so a periodic cap still counts this attachment.
    IF a.provider='farm_v2' AND to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NOT NULL THEN
      EXECUTE 'SELECT farm_v2_rewards.inbox_grant($1,$2,$3,$4)' USING auth_actor,a.id,a.asset_key,a.quantity;
    ELSE RAISE EXCEPTION 'INBOX_GRANT_ADAPTER_UNAVAILABLE';
    END IF;
    UPDATE core.mail_attachments SET claimed_at=clock_timestamp() WHERE id=a.id AND claimed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'INBOX_CLAIM_ORDER_VIOLATION'; END IF;
    UPDATE platform.notifications SET read_at=at_time,status='read' WHERE id=a.message_id AND user_id=actor AND read_at IS NULL;
    ok:=ok+1;
   EXCEPTION WHEN OTHERS THEN
    -- PL/pgSQL rolls back every statement in the failed attachment's savepoint.
    INSERT INTO core.mail_claim_failures(attachment_id,failure_state) VALUES(a.id,SQLSTATE);
    failures:=failures+1;
   END;
  END LOOP;
  status:=CASE WHEN failures>0 THEN 'partial_failure' WHEN ok>0 THEN 'claimed' ELSE 'claim_not_required' END;
 END IF;
 SELECT count(*) INTO pending FROM core.inbox_feed(actor,clock_timestamp()) e WHERE e.read_at IS NULL OR e.has_open;
 RETURN jsonb_build_object('status',status,'pendingCount',pending,'claimed',ok,'failed',failures);
END $action$;

CREATE FUNCTION core.inbox_purge_retained_messages(p_limit integer DEFAULT 200) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $purge$
DECLARE at_time timestamptz:=statement_timestamp(); n_clean int;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'INBOX_RETENTION_BATCH_INVALID' USING ERRCODE='22023';
 END IF;
 WITH candidates AS MATERIALIZED (
  SELECT m.notification_id FROM core.mail_messages m JOIN platform.notifications n ON n.id=m.notification_id AND n.user_id=m.recipient_core_id
  CROSS JOIN LATERAL (SELECT count(*) AS quantity,coalesce(bool_or(a.claimed_at IS NULL),false) AS open,
    max(a.claimed_at) AS last_claim FROM core.mail_attachments a WHERE a.message_id=m.notification_id) q
  WHERE m.content_cleared_at IS NULL AND n.available_at<=at_time AND NOT q.open
   AND (q.quantity>0 AND q.last_claim<=at_time-interval '30 days'
    OR q.quantity=0 AND (n.expires_at<=at_time OR
     n.available_at<=at_time-CASE WHEN m.retention='transaction' THEN interval '180 days' ELSE interval '30 days' END))
  ORDER BY n.available_at,m.notification_id LIMIT p_limit FOR UPDATE OF m,n SKIP LOCKED
 ), cleaned AS (
   UPDATE platform.notifications n SET title='（信件已清除）',message='（依保存期限清除）',
    status='archived',archived_at=coalesce(n.archived_at,n.deleted_at,at_time),deleted_at=coalesce(n.deleted_at,at_time)
   FROM candidates c WHERE n.id=c.notification_id RETURNING n.id
 )
 UPDATE core.mail_messages m SET content_cleared_at=at_time FROM cleaned c WHERE m.notification_id=c.id;
 GET DIAGNOSTICS n_clean=ROW_COUNT;
 RETURN n_clean;
END $purge$;


REVOKE ALL ON FUNCTION core.inbox_purge_retained_messages(integer),core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz),
 core.inbox_attachment_open(uuid,text),core.inbox_attachment_message(uuid),core.inbox_feed(uuid,timestamptz),
 core.inbox_attachment_payload(uuid),public.inbox_read(text,uuid,text), public.inbox_action(text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.inbox_read(text,uuid,text),public.inbox_action(text,uuid) TO authenticated;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Dormant installation. Activate explicitly only after the matching API/UI
-- deploys. Never infer pre-cutover display time from a pot's acquisition.
CREATE TABLE farm_v2_rewards.chaos_crystal_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  activated_at timestamptz
);
INSERT INTO farm_v2_rewards.chaos_crystal_config VALUES (true,NULL);

-- This namespace is only species 6. Each verified wallet has one timer,
-- independent of the pot asset UUID.
CREATE TABLE farm_v2_rewards.chaos_crystal_timer (
  owner_id uuid PRIMARY KEY,
  displayed_grade text CHECK(displayed_grade IN ('黃','玄','地','天','仙','神')),
  settled_at timestamptz NOT NULL,
  accrued_ms bigint NOT NULL CHECK(accrued_ms BETWEEN 0 AND 2591999999),
  completed_cycles bigint NOT NULL CHECK(completed_cycles>=0)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_cycle (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL CHECK(cycle_no>0),
  completed_at timestamptz NOT NULL,
  grade text NOT NULL CHECK(grade IN ('黃','玄','地','天','仙','神')),
  chaos_seeds smallint NOT NULL CHECK(chaos_seeds BETWEEN 1 AND 3),
  earth_vouchers smallint NOT NULL CHECK(earth_vouchers BETWEEN 0 AND 3),
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id) REFERENCES farm_v2_rewards.chaos_crystal_timer(owner_id)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_delivery (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL,
  delivered_at timestamptz NOT NULL,
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL,
  quantity smallint NOT NULL CHECK(quantity BETWEEN 1 AND 3),
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no)
);
ALTER TABLE farm_v2_rewards.chaos_crystal_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_timer ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_cycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_rewards.chaos_crystal_config,farm_v2_rewards.chaos_crystal_timer,
  farm_v2_rewards.chaos_crystal_cycle,farm_v2_rewards.chaos_crystal_delivery,
  farm_v2_rewards.chaos_crystal_earth_voucher_award FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.chaos_crystal_displayed(p_warehouse jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN count(*)=1 AND max(pot->>'id')<>'' AND max(pot->>'grade') IN ('黃','玄','地','天','仙','神')
    THEN jsonb_build_object('id',max(pot->>'id'),'grade',max(pot->>'grade')) END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_warehouse#>'{workshop,pots}')='array'
    THEN p_warehouse#>'{workshop,pots}' ELSE '[]'::jsonb END) q(pot)
  WHERE pot->'species'='6'::jsonb AND pot->'displayed'='true'::jsonb
$$;
CREATE FUNCTION farm_v2_rewards.chaos_crystal_reward(p_grade text) RETURNS TABLE(seeds smallint,vouchers smallint)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT r.seeds::smallint,r.vouchers::smallint
  FROM (VALUES ('黃',1,0),('玄',1,1),('地',2,0),('天',2,2),('仙',3,0),('神',3,3)) r(grade,seeds,vouchers)
  WHERE r.grade=p_grade
$$;

-- Internal callers already hold the canonical player's row lock. They
-- settle against the old grade before applying any display transition.
CREATE FUNCTION farm_v2_rewards.chaos_crystal_advance(
  p_owner uuid,p_old_grade text,p_next_grade text,p_now timestamptz,p_baseline timestamptz
) RETURNS farm_v2_rewards.chaos_crystal_timer
LANGUAGE plpgsql VOLATILE SET search_path='' AS $advance$
DECLARE
  v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
  v_now timestamptz:=date_trunc('milliseconds',p_now);
  v_baseline timestamptz:=date_trunc('milliseconds',p_baseline);
  v_period constant bigint:=2592000000;
  v_accrued bigint; v_elapsed bigint:=0; v_cycles bigint;
  v_seeds smallint; v_vouchers smallint;
BEGIN
  IF p_owner IS NULL OR v_now IS NULL OR v_baseline IS NULL THEN
    RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_CLOCK';
  END IF;
  SELECT * INTO v_timer FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=p_owner FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO farm_v2_rewards.chaos_crystal_timer(owner_id,displayed_grade,settled_at,accrued_ms,completed_cycles)
    VALUES(p_owner,p_old_grade,least(v_baseline,v_now),0,0) RETURNING * INTO v_timer;
  END IF;
  -- A backwards wall clock never moves the accounting cursor backwards.
  v_now:=greatest(v_now,v_timer.settled_at);
  IF v_timer.displayed_grade IS DISTINCT FROM p_old_grade THEN
    RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_DISPLAY_DRIFT';
  END IF;
  IF v_timer.displayed_grade IS NOT NULL THEN
    v_elapsed:=floor(extract(epoch FROM (v_now-v_timer.settled_at))*1000)::bigint;
  END IF;
  v_accrued:=v_timer.accrued_ms+v_elapsed;
  v_cycles:=v_accrued/v_period;
  IF v_cycles>0 THEN
    SELECT seeds,vouchers INTO STRICT v_seeds,v_vouchers
     FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
    INSERT INTO farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no,completed_at,grade,chaos_seeds,earth_vouchers)
    SELECT p_owner,v_timer.completed_cycles+i,
      v_timer.settled_at+((i*v_period-v_timer.accrued_ms)*interval '1 millisecond'),
      v_timer.displayed_grade,v_seeds,v_vouchers
    FROM generate_series(1::bigint,v_cycles) i;
  END IF;
  UPDATE farm_v2_rewards.chaos_crystal_timer
  SET displayed_grade=p_next_grade,settled_at=v_now,accrued_ms=v_accrued%v_period,
      completed_cycles=v_timer.completed_cycles+v_cycles
  WHERE owner_id=p_owner RETURNING * INTO v_timer;
  RETURN v_timer;
END $advance$;

CREATE FUNCTION farm_v2_rewards.chaos_crystal_on_display_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $watch$
DECLARE
  v_cutover timestamptz; v_owner uuid; v_before jsonb; v_after jsonb;
  v_now timestamptz; v_baseline timestamptz;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.warehouse_state#>'{workshop,pots}') IS NOT DISTINCT FROM
                        (NEW.warehouse_state#>'{workshop,pots}') THEN RETURN NULL; END IF;
  SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
  IF v_cutover IS NULL THEN RETURN NULL; END IF;
  v_after:=farm_v2_rewards.chaos_crystal_displayed(NEW.warehouse_state);
  IF TG_OP='UPDATE' THEN
    v_before:=farm_v2_rewards.chaos_crystal_displayed(OLD.warehouse_state);
    IF v_before IS NOT DISTINCT FROM v_after THEN RETURN NULL; END IF;
  ELSIF v_after IS NULL THEN
    RETURN NULL;
  END IF;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(NEW.user_id);
  IF v_owner IS NULL THEN RETURN NULL; END IF;
  v_now:=clock_timestamp();
  v_baseline:=v_now;
  IF TG_OP='UPDATE' THEN
    v_baseline:=greatest(v_cutover,coalesce(OLD.first_farm_entered_at,OLD.updated_at));
  END IF;
  PERFORM farm_v2_rewards.chaos_crystal_advance(v_owner,v_before->>'grade',v_after->>'grade',v_now,v_baseline);
  -- Never mutate warehouse, including on swaps, synthesis or Mystic promotion.
  RETURN NULL;
END $watch$;
CREATE TRIGGER farm_v2_chaos_crystal_display_write
  AFTER INSERT OR UPDATE OF warehouse_state ON public.farm_v2_player_state
  FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.chaos_crystal_on_display_write();

-- Trusted Farm API passes its already authenticated user, never a body user ID.
-- Observation persists earned cycles; delivery is explicit and atomic.
CREATE FUNCTION farm_v2_rewards.settle_chaos_crystal(p_user text,p_deliver boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $settle$
DECLARE
  v_cutover timestamptz; v_owner uuid; v_now timestamptz; v_grade text;
  v_player public.farm_v2_player_state%ROWTYPE;
  v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
  v_pending bigint; v_delivered bigint:=0; v_seeds bigint; v_existing bigint;
  v_seed_json jsonb; v_status text:='ready'; v_rewards jsonb;
BEGIN
  SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
  IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','not_active'); END IF;
  SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

  v_now:=clock_timestamp();
  v_grade:=farm_v2_rewards.chaos_crystal_displayed(v_player.warehouse_state)->>'grade';
  v_timer:=farm_v2_rewards.chaos_crystal_advance(v_owner,v_grade,v_grade,v_now,
    greatest(v_cutover,coalesce(v_player.first_farm_entered_at,v_player.updated_at)));
  SELECT count(*),coalesce(sum(c.chaos_seeds),0) INTO v_pending,v_seeds
  FROM farm_v2_rewards.chaos_crystal_cycle c
  LEFT JOIN farm_v2_rewards.chaos_crystal_delivery d USING(owner_id,cycle_no)
  WHERE c.owner_id=v_owner AND d.cycle_no IS NULL;

  IF p_deliver AND v_pending>0 THEN
    IF EXISTS (SELECT 1 FROM public.farm_v2_mutation
      WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
        AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
      v_status:='recovery_required';
    ELSE
      v_seed_json:=v_player.warehouse_state#>'{seeds,6}';
      IF jsonb_typeof(v_player.warehouse_state->'seeds') IS DISTINCT FROM 'object'
         OR (v_seed_json IS NOT NULL AND (jsonb_typeof(v_seed_json)<>'number'
             OR v_seed_json::text !~ '^[0-9]{1,10}$')) THEN
        RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_WAREHOUSE';
      END IF;
      v_existing:=coalesce(v_seed_json::text::bigint,0);
      IF v_existing+v_seeds>2147483647 THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_SEED_OVERFLOW'; END IF;

      UPDATE public.farm_v2_player_state
        SET warehouse_state=jsonb_set(v_player.warehouse_state,'{seeds,6}',to_jsonb(v_existing+v_seeds)),
            updated_at=greatest(updated_at,v_now)
        WHERE user_id=p_user;
      WITH receipts AS (
        INSERT INTO farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no,delivered_at)
        SELECT c.owner_id,c.cycle_no,v_now
        FROM farm_v2_rewards.chaos_crystal_cycle c
        LEFT JOIN farm_v2_rewards.chaos_crystal_delivery d USING(owner_id,cycle_no)
        WHERE c.owner_id=v_owner AND d.cycle_no IS NULL
        RETURNING owner_id,cycle_no
      ) INSERT INTO farm_v2_rewards.chaos_crystal_earth_voucher_award(owner_id,cycle_no,quantity)
      SELECT r.owner_id,r.cycle_no,c.earth_vouchers
      FROM receipts r JOIN farm_v2_rewards.chaos_crystal_cycle c USING(owner_id,cycle_no)
      WHERE c.earth_vouchers>0;

      v_delivered:=v_pending;
      v_pending:=0;
    END IF;
  END IF;
  SELECT jsonb_build_object('chaosSeeds',seeds,'earthPotVouchers',vouchers) INTO v_rewards
    FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
  RETURN jsonb_build_object('status',v_status,'displayedGrade',v_timer.displayed_grade,
    'completedCycles',v_timer.completed_cycles,'remainingActiveMs',2592000000-v_timer.accrued_ms,
    'cycleRewards',v_rewards,'pendingCycles',v_pending,'deliveredCycles',v_delivered);
END $settle$;

REVOKE ALL ON FUNCTION farm_v2_rewards.chaos_crystal_displayed(jsonb),
  farm_v2_rewards.chaos_crystal_reward(text),
  farm_v2_rewards.chaos_crystal_advance(uuid,text,text,timestamptz,timestamptz),
  farm_v2_rewards.chaos_crystal_on_display_write(),
  farm_v2_rewards.settle_chaos_crystal(text,boolean) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.settle_chaos_crystal(text,boolean) TO farm_v2_runtime;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Source of supply: the immutable species-6 cycle-delivery voucher awards.
-- Redemption is not a talisman operation and does not use any yellow balance.
CREATE TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend (
  owner_id uuid NOT NULL,
  request_id uuid NOT NULL,
  reward jsonb NOT NULL CHECK(jsonb_typeof(reward)='object' AND reward->>'grade' IS NOT DISTINCT FROM '地'),
  spent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id,request_id)
);
ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(p_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path='' AS $balance$
  SELECT
    (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=p_owner)
    - (SELECT count(*) FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=p_owner)
$balance$;

CREATE FUNCTION farm_v2_rewards.read_earth_pot_voucher_balance(p_user text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE v_owner uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user);
BEGIN
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
  RETURN jsonb_build_object('status','ready','quantity',farm_v2_rewards.earth_pot_voucher_quantity(v_owner));
END $read$;

-- Caller supplies the identity already authenticated by the Farm API.
-- The same player row serializes cycle delivery, redemption and pot recovery.
CREATE FUNCTION farm_v2_rewards.redeem_earth_pot_voucher(p_user text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $redeem$
DECLARE
  v_player public.farm_v2_player_state%ROWTYPE;
  v_owner uuid; v_receipt jsonb; v_warehouse jsonb; v_workshop jsonb; v_now timestamptz;
BEGIN
  IF p_request IS NULL THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

  SELECT reward INTO v_receipt FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend
    WHERE owner_id=v_owner AND request_id=p_request;
  IF FOUND THEN RETURN jsonb_build_object('status','already_redeemed','reward',v_receipt); END IF;
  IF farm_v2_rewards.earth_pot_voucher_quantity(v_owner)<=0 THEN
    RETURN jsonb_build_object('status','missing_item');
  END IF;
  IF EXISTS (SELECT 1 FROM public.farm_v2_mutation
      WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
        AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
    RETURN jsonb_build_object('status','recovery_required');
  END IF;

  v_warehouse:=v_player.warehouse_state;
  IF jsonb_typeof(v_warehouse) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'FARM_EARTH_POT_INVALID_WORKSHOP';
  END IF;
  v_workshop:=coalesce(v_warehouse->'workshop',
    '{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}'::jsonb);
  IF jsonb_typeof(v_workshop) IS DISTINCT FROM 'object' OR
     jsonb_typeof(v_workshop->'pots') IS DISTINCT FROM 'array' OR
     jsonb_typeof(v_workshop->'materials') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'FARM_EARTH_POT_INVALID_WORKSHOP';
  END IF;
  v_now:=clock_timestamp();
  v_receipt:=jsonb_build_object('id',gen_random_uuid(),'species',1+floor(random()*6)::integer,
    'grade','地','displayed',false,'acquiredAt',floor(extract(epoch FROM v_now)*1000)::bigint);
  INSERT INTO farm_v2_rewards.chaos_crystal_earth_voucher_spend(owner_id,request_id,reward,spent_at)
    VALUES(v_owner,p_request,v_receipt,v_now);
  UPDATE public.farm_v2_player_state
    SET warehouse_state=jsonb_set(v_warehouse,'{workshop}',jsonb_set(v_workshop,'{pots}',
      (v_workshop->'pots')||jsonb_build_array(v_receipt))),updated_at=greatest(updated_at,v_now)
    WHERE user_id=p_user;
  RETURN jsonb_build_object('status','redeemed','reward',v_receipt);
END $redeem$;

REVOKE ALL ON FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(uuid),
  farm_v2_rewards.read_earth_pot_voucher_balance(text),
  farm_v2_rewards.redeem_earth_pot_voucher(text,uuid) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_earth_pot_voucher_balance(text),
  farm_v2_rewards.redeem_earth_pot_voucher(text,uuid) TO farm_v2_runtime;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Dormant by default; this migration never touches players or issues rewards.
DO $preflight$
BEGIN
 IF to_regprocedure('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_rewards.settle_chaos_crystal(text,boolean)') IS NULL
 OR to_regprocedure('farm_v2_rewards.earth_pot_voucher_quantity(uuid)') IS NULL
 OR to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NOT NULL
 OR (SELECT count(*) FROM core.mail_asset_catalog WHERE provider='farm_v2' AND allowed_source='farm_v2' AND max_quantity>=3
    AND asset_key IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot'))<>2
 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_SCHEMA_DRIFT'; END IF;
END $preflight$;

CREATE TABLE farm_v2_rewards.chaos_crystal_inbox_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enqueue_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_rewards.chaos_crystal_inbox_config DEFAULT VALUES;
CREATE TABLE farm_v2_rewards.chaos_crystal_mail (
 owner_id uuid NOT NULL,
 cycle_no bigint NOT NULL,
 message_id uuid NOT NULL UNIQUE REFERENCES core.mail_messages(notification_id) ON DELETE RESTRICT,
 PRIMARY KEY(owner_id,cycle_no),
 FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_mail_claim (
 attachment_id uuid PRIMARY KEY REFERENCES core.mail_attachments(id) ON DELETE RESTRICT,
 message_id uuid NOT NULL REFERENCES farm_v2_rewards.chaos_crystal_mail(message_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 asset_key text NOT NULL CHECK (asset_key IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot')),
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 3),
 UNIQUE(message_id,asset_key)
);
CREATE INDEX chaos_crystal_mail_voucher_owner_idx ON farm_v2_rewards.chaos_crystal_mail_claim(owner_id)
 WHERE asset_key='farm_v2.random_earth_pot';
ALTER TABLE farm_v2_rewards.chaos_crystal_inbox_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_mail_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.chaos_crystal_inbox_config,farm_v2_rewards.chaos_crystal_mail,
 farm_v2_rewards.chaos_crystal_mail_claim FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.queue_chaos_crystal_cycle(p_owner uuid,p_cycle bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $enqueue$
DECLARE v_cycle farm_v2_rewards.chaos_crystal_cycle%ROWTYPE; v_attachments jsonb; v_mail uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_inbox_config WHERE singleton AND enqueue_enabled)
 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery WHERE owner_id=p_owner AND cycle_no=p_cycle)
 OR EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=p_owner AND cycle_no=p_cycle)
 THEN RETURN false; END IF;
 SELECT c.* INTO v_cycle FROM farm_v2_rewards.chaos_crystal_cycle c WHERE c.owner_id=p_owner AND c.cycle_no=p_cycle;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_CRYSTAL_CYCLE_UNKNOWN'; END IF;
 v_attachments:=jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',v_cycle.chaos_seeds));
 IF v_cycle.earth_vouchers>0 THEN
  v_attachments:=v_attachments||jsonb_build_array(jsonb_build_object('assetKey','farm_v2.random_earth_pot','quantity',v_cycle.earth_vouchers));
 END IF;
 v_mail:=core.inbox_enqueue(p_owner,'farm_v2','chaos-crystal:v1:'||p_cycle,'cycle_reward',
   '混沌晶華・展示週期獎勵','混沌晶華已完成一個展示週期。請在站內信領取附件；混沌種子入福田倉庫，隨機地級盆栽符入乾坤寶囊。',
   v_attachments,'normal',v_cycle.completed_at,NULL);
 INSERT INTO farm_v2_rewards.chaos_crystal_mail(owner_id,cycle_no,message_id) VALUES(p_owner,p_cycle,v_mail)
 ON CONFLICT(owner_id,cycle_no) DO NOTHING;
 RETURN FOUND;
END $enqueue$;

-- The existing display trigger only records earned cycles, never calls
-- the inbox. An inbox failure cannot block the player's display mutation.
-- Authenticated settlement and the operator sweep drain this durable outbox.

-- Keep old callers safe: the compatibility flag can never credit assets.
-- An active timer may settle without mail during an operator pause, and its
-- persistent earned cycle remains available to enqueue after resume.
CREATE OR REPLACE FUNCTION farm_v2_rewards.settle_chaos_crystal(p_user text,p_deliver boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $settle$
DECLARE v_cutover timestamptz; v_owner uuid; v_now timestamptz; v_grade text;
 v_player public.farm_v2_player_state%ROWTYPE; v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
 v_pending bigint; v_queued_cycle bigint; v_rewards jsonb; v_status text:='ready';
BEGIN
 SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
 IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','not_active'); END IF;
 SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

 v_now:=clock_timestamp();
 v_grade:=farm_v2_rewards.chaos_crystal_displayed(v_player.warehouse_state)->>'grade';
 v_timer:=farm_v2_rewards.chaos_crystal_advance(v_owner,v_grade,v_grade,v_now,
    greatest(v_cutover,coalesce(v_player.first_farm_entered_at,v_player.updated_at)));
 FOR v_queued_cycle IN
   SELECT c.cycle_no FROM farm_v2_rewards.chaos_crystal_cycle c
   WHERE c.owner_id=v_owner
    AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
    AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no)
   ORDER BY c.cycle_no LIMIT 20
 LOOP
   BEGIN
     PERFORM farm_v2_rewards.queue_chaos_crystal_cycle(v_owner,v_queued_cycle);
   EXCEPTION WHEN OTHERS THEN
     -- Keep the completed cycle; a retry cannot send a duplicate after a
     -- partial failure because enqueue and receipt are one subtransaction.
     v_status:='recovery_required';
   END;
 END LOOP;
 SELECT count(*) INTO v_pending FROM farm_v2_rewards.chaos_crystal_cycle c
 WHERE c.owner_id=v_owner
  AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
  AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no);
 SELECT jsonb_build_object('chaosSeeds',seeds,'earthPotVouchers',vouchers) INTO v_rewards
 FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
 RETURN jsonb_build_object('status',v_status,'displayedGrade',v_timer.displayed_grade,
   'completedCycles',v_timer.completed_cycles,'remainingActiveMs',2592000000-v_timer.accrued_ms,
   'cycleRewards',v_rewards,'pendingCycles',v_pending,'deliveredCycles',0);
END $settle$;

-- Private Core adapter. Verify the actual, unclaimed attachment belongs to
-- the authenticated actor and one exact earned cycle before settling assets.
CREATE FUNCTION farm_v2_rewards.inbox_grant(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE v_player public.farm_v2_player_state%ROWTYPE; v_seed_json jsonb; v_existing bigint; v_message uuid;
BEGIN
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor
 OR p_asset_key IS NULL OR p_asset_key NOT IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot')
 OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_INVALID_CLAIM'; END IF;
 SELECT m.message_id INTO v_message FROM core.mail_attachments a
 JOIN farm_v2_rewards.chaos_crystal_mail m ON m.message_id=a.message_id
 JOIN farm_v2_rewards.chaos_crystal_cycle c USING(owner_id,cycle_no)
 JOIN core.mail_messages e ON e.notification_id=a.message_id
 JOIN core.users u ON u.id=e.recipient_core_id
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
  AND m.owner_id=p_actor AND u.auth_user_id=p_actor AND u.status='active'
  AND e.source='farm_v2' AND e.kind='cycle_reward' AND e.source_key='chaos-crystal:v1:'||m.cycle_no
  AND p_quantity=CASE p_asset_key WHEN 'farm_v2.chaos_seed' THEN c.chaos_seeds ELSE c.earth_vouchers END;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_ATTACHMENT_NOT_OWNED'; END IF;
 SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_UNVERIFIED_ACTOR'; END IF;
 IF EXISTS (SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_actor::text
 AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
 AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
  RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED';
 END IF;
 INSERT INTO farm_v2_rewards.chaos_crystal_mail_claim(attachment_id,message_id,owner_id,asset_key,quantity)
 VALUES(p_attachment,v_message,p_actor,p_asset_key,p_quantity) ON CONFLICT(attachment_id) DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_asset_key='farm_v2.chaos_seed' THEN
  v_seed_json:=v_player.warehouse_state#>'{seeds,6}';
  IF jsonb_typeof(v_player.warehouse_state->'seeds') IS DISTINCT FROM 'object'
  OR (v_seed_json IS NOT NULL AND (jsonb_typeof(v_seed_json)<>'number' OR v_seed_json::text !~ '^[0-9]{1,10}$'))
  THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_WAREHOUSE'; END IF;
  v_existing:=coalesce(v_seed_json::text::bigint,0);
  IF v_existing+p_quantity>2147483647 THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_SEED_OVERFLOW'; END IF;
  UPDATE public.farm_v2_player_state SET
    warehouse_state=jsonb_set(v_player.warehouse_state,'{seeds,6}',to_jsonb(v_existing+p_quantity)),
    updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_actor::text;
 END IF;
END $grant$;

-- Existing awarded vouchers stay valid; only a successfully claimed inbox
-- attachment contributes a new voucher quantity to the same balance.
CREATE OR REPLACE FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(p_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path='' AS $balance$
 SELECT (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=p_owner)
      + (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_mail_claim WHERE owner_id=p_owner AND asset_key='farm_v2.random_earth_pot')
      - (SELECT count(*) FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=p_owner)
$balance$;

-- A bounded offline sweeper reuses the existing Farm operator cron endpoint.
-- Record only the retry window, not a raw database error or member payload.
CREATE TABLE farm_v2_rewards.chaos_crystal_mail_retry (
 user_id text PRIMARY KEY REFERENCES public.farm_v2_player_state(user_id) ON DELETE CASCADE,
 retry_after timestamptz NOT NULL
);
ALTER TABLE farm_v2_rewards.chaos_crystal_mail_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.chaos_crystal_mail_retry FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_rewards.sweep_chaos_crystal_inbox(p_limit integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $sweep$
DECLARE v_cutover timestamptz; v_user text; v_result jsonb; v_now timestamptz:=clock_timestamp(); v_processed integer:=0; v_failed integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_INVALID_SWEEP_LIMIT'; END IF;
 IF NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_inbox_config WHERE singleton AND enqueue_enabled) THEN
  RETURN jsonb_build_object('status','paused','processed',0,'failed',0); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2.crystal_inbox.sweep',0)) THEN
  RETURN jsonb_build_object('status','busy','processed',0,'failed',0); END IF;
 SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
 IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','paused','processed',0,'failed',0); END IF;
 FOR v_user IN
  WITH candidates AS MATERIALIZED (
   SELECT t.owner_id::text AS user_id FROM farm_v2_rewards.chaos_crystal_timer t
   WHERE t.displayed_grade IS NOT NULL AND
     t.settled_at+((2592000000-t.accrued_ms)*interval '1 millisecond')<=v_now
   UNION
   SELECT c.owner_id::text FROM farm_v2_rewards.chaos_crystal_cycle c
   WHERE NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no)
     AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
   UNION
   SELECT p.user_id FROM public.farm_v2_player_state p
   WHERE v_cutover<=v_now-interval '720 hours'
    AND greatest(v_cutover,coalesce(p.first_farm_entered_at,p.updated_at))<=v_now-interval '720 hours'
    AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_timer t WHERE t.owner_id::text=p.user_id)
    AND farm_v2_rewards.chaos_crystal_displayed(p.warehouse_state) IS NOT NULL
  )
  SELECT p.user_id FROM candidates q JOIN public.farm_v2_player_state p USING(user_id)
  WHERE NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail_retry r WHERE r.user_id=p.user_id AND r.retry_after>v_now)
  ORDER BY p.user_id LIMIT p_limit FOR UPDATE OF p SKIP LOCKED
 LOOP
  BEGIN
   v_result:=farm_v2_rewards.settle_chaos_crystal(v_user,false);
   IF v_result->>'status'='ready' THEN
     v_processed:=v_processed+1;
   ELSE
     INSERT INTO farm_v2_rewards.chaos_crystal_mail_retry(user_id,retry_after) VALUES(v_user,v_now+interval '30 minutes')
     ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
     v_failed:=v_failed+1;
   END IF;
  EXCEPTION WHEN OTHERS THEN
   INSERT INTO farm_v2_rewards.chaos_crystal_mail_retry(user_id,retry_after) VALUES(v_user,v_now+interval '30 minutes')
   ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
   v_failed:=v_failed+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('status','ready','processed',v_processed,'failed',v_failed);
END $sweep$;

REVOKE ALL ON FUNCTION farm_v2_rewards.queue_chaos_crystal_cycle(uuid,bigint),
 farm_v2_rewards.inbox_grant(uuid,uuid,text,integer),farm_v2_rewards.sweep_chaos_crystal_inbox(integer) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.sweep_chaos_crystal_inbox(integer) TO farm_v2_runtime;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Install dormant, without changing any player, cycle, attachment or balance.
DO $preflight$
BEGIN
 IF to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NULL
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)'))
    IS DISTINCT FROM '4795b575d74658b97d735d433a54c24f'
 OR to_regprocedure('public.farm_v2_effective_paid_crystals(uuid)') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM core.mail_asset_catalog WHERE asset_key='farm_v2.chaos_seed'
   AND provider='farm_v2' AND allowed_source='farm_v2' AND max_quantity>=3)
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_SCHEMA_DRIFT'; END IF;
END $preflight$;

CREATE TABLE farm_v2_rewards.ordinary_chaos_inbox_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 activated_at timestamptz, enqueue_enabled boolean NOT NULL DEFAULT false,
 CHECK(NOT enqueue_enabled OR activated_at IS NOT NULL)
);
INSERT INTO farm_v2_rewards.ordinary_chaos_inbox_config DEFAULT VALUES;
CREATE TABLE farm_v2_rewards.ordinary_chaos_mail (
 owner_id uuid NOT NULL, cycle_no bigint,
 source_key text GENERATED ALWAYS AS (CASE WHEN cycle_no IS NULL THEN 'ordinary-chaos-72h:v2:legacy'
    ELSE 'ordinary-chaos-72h:v2:cycle:'||cycle_no::text END) STORED,
 message_id uuid NOT NULL UNIQUE, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 3),
 CHECK(cycle_no IS NULL OR (cycle_no>0 AND quantity=1)),
 PRIMARY KEY(owner_id,source_key)
);
-- The audit receipts survive Core's retention purge. No foreign key blocks it.
CREATE TABLE farm_v2_rewards.ordinary_chaos_mail_claim (
 attachment_id uuid PRIMARY KEY, message_id uuid NOT NULL UNIQUE
   REFERENCES farm_v2_rewards.ordinary_chaos_mail(message_id),
 owner_id uuid NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 3)
);
CREATE TABLE farm_v2_rewards.ordinary_chaos_retry (
 user_id text PRIMARY KEY, retry_after timestamptz NOT NULL
);
ALTER TABLE farm_v2_rewards.ordinary_chaos_inbox_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_mail_claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.ordinary_chaos_inbox_config,farm_v2_rewards.ordinary_chaos_mail,
 farm_v2_rewards.ordinary_chaos_mail_claim,farm_v2_rewards.ordinary_chaos_retry FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $mode$
 SELECT CASE WHEN activated_at IS NULL THEN 'legacy'
             WHEN enqueue_enabled THEN 'inbox' ELSE 'paused' END
 FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton
$mode$;

-- Once transferred, old application code must not direct-credit later cycles
-- during a rollback. This does not block initial anchor creation, paid-access
-- status changes, claims from existing mail, or updates to other assets.
CREATE FUNCTION farm_v2_rewards.ordinary_chaos_legacy_fence() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fence$
BEGIN
 IF current_user='farm_v2_runtime' AND OLD.chaos_seed_state IS NOT NULL
 AND NEW.chaos_seed_state IS DISTINCT FROM OLD.chaos_seed_state
 AND farm_v2_rewards.ordinary_chaos_inbox_mode()<>'legacy'
 THEN RAISE EXCEPTION 'FARM_CHAOS_USE_INBOX'; END IF;
 RETURN NEW;
END $fence$;
CREATE TRIGGER farm_v2_ordinary_chaos_legacy_fence BEFORE UPDATE OF chaos_seed_state
 ON public.farm_v2_player_state FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.ordinary_chaos_legacy_fence();

CREATE FUNCTION farm_v2_rewards.queue_ordinary_chaos(p_user text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $queue$
DECLARE cfg farm_v2_rewards.ordinary_chaos_inbox_config%ROWTYPE;
 p public.farm_v2_player_state%ROWTYPE; owner uuid; pending_inbox bigint;
 anchor bigint; cursor_no bigint; target bigint; old_end bigint; resume_after bigint; next_cursor bigint;
 held integer; legacy_award integer; queued integer:=0; current_cycle bigint; mail uuid; now_at timestamptz;
BEGIN
 SELECT * INTO STRICT cfg FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton FOR SHARE;
 IF cfg.activated_at IS NULL THEN RETURN jsonb_build_object('status','legacy'); END IF;
 IF NOT cfg.enqueue_enabled THEN RETURN jsonb_build_object('status','paused'); END IF;
 owner := public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF owner IS NULL OR owner::text<>p_user THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 -- Serialize against the same Core paid/refund authority without waiting on
 -- another operation holding that lock. Never trust cached paid-crystal data.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-paid:'||owner::text,0))
 THEN RETURN jsonb_build_object('status','busy'); END IF;
 IF public.farm_v2_effective_paid_crystals(owner)<600
 THEN RETURN jsonb_build_object('status','ineligible'); END IF;
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','busy'); END IF;
 IF p.chaos_seed_state IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.farm_v2_land WHERE user_id=p_user AND land_id=6 AND access_active)
 THEN RETURN jsonb_build_object('status','ineligible'); END IF;
 IF coalesce(p.chaos_seed_state->>'anchorAt','') !~ '^[0-9]{1,15}$'
 OR coalesce(p.chaos_seed_state->>'processedCycle','') !~ '^[0-9]{1,12}$'
 OR coalesce(p.chaos_seed_state->>'pending','') !~ '^[0-3]$'
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_STATE'; END IF;
 anchor := (p.chaos_seed_state->>'anchorAt')::bigint;
 cursor_no := (p.chaos_seed_state->>'processedCycle')::bigint;
 held := (p.chaos_seed_state->>'pending')::integer;
 now_at := clock_timestamp();
 target := greatest(0, floor((extract(epoch FROM now_at)*1000-anchor)/259200000)::bigint);
 -- Only cycles strictly before activation use the old three-seed rule.
 -- A tick at the exact cutover timestamp already belongs to the new rule.
 old_end := least(target,greatest(0,ceil((extract(epoch FROM cfg.activated_at)*1000-anchor)/259200000)::bigint-1));
 legacy_award := least(3,held+least(3,greatest(0,old_end-cursor_no)))::integer;
 IF legacy_award>0 THEN
   mail := core.inbox_enqueue(owner,'farm_v2','ordinary-chaos-72h:v2:legacy','cycle_reward',
    '乾坤福田・舊制待領混沌種子','舊制待領混沌種子已保留。領取附件後，種子會存入福田倉庫。',
    jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',legacy_award)),'normal',NULL,NULL);
   INSERT INTO farm_v2_rewards.ordinary_chaos_mail(owner_id,cycle_no,message_id,quantity)
    VALUES(owner,NULL,mail,legacy_award);
   queued:=legacy_award;
 END IF;
 resume_after:=greatest(cursor_no,old_end);
 -- Bound execution time, never the player's rewards. The cursor advances
 -- only through mail sent in this transaction; older backlog resumes later.
 next_cursor:=greatest(resume_after,least(target,resume_after+20));
 FOR current_cycle IN SELECT generate_series(resume_after+1,next_cursor) LOOP
   mail := core.inbox_enqueue(owner,'farm_v2','ordinary-chaos-72h:v2:cycle:'||current_cycle,'cycle_reward',
    '乾坤福田・混沌種子','第六田的週期混沌種子已送達。領取附件後，種子會存入福田倉庫。',
    jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',1)),
    'normal',timestamptz 'epoch'+(anchor+259200000::bigint*current_cycle)*interval '1 millisecond',NULL);
   INSERT INTO farm_v2_rewards.ordinary_chaos_mail(owner_id,cycle_no,message_id,quantity)
    VALUES(owner,current_cycle,mail,1);
   queued:=queued+1;
 END LOOP;
 IF queued>0 OR next_cursor<>cursor_no THEN
   UPDATE public.farm_v2_player_state SET
    chaos_seed_state=chaos_seed_state||jsonb_build_object('processedCycle',next_cursor,'pending',0),
    updated_at=greatest(updated_at,now_at) WHERE user_id=p_user;
 END IF;
 SELECT coalesce(sum(a.quantity),0) INTO pending_inbox
 FROM farm_v2_rewards.ordinary_chaos_mail m JOIN core.mail_attachments a USING(message_id)
 WHERE m.owner_id=owner AND a.asset_key='farm_v2.chaos_seed' AND a.claimed_at IS NULL;
 RETURN jsonb_build_object('status','inbox','queued',queued,'pendingInbox',pending_inbox);
END $queue$;

CREATE FUNCTION farm_v2_rewards.sweep_ordinary_chaos_inbox(p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $sweep$
DECLARE mode text:=farm_v2_rewards.ordinary_chaos_inbox_mode(); u text; r jsonb; n integer:=0; failures integer:=0; at_time timestamptz:=clock_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_LIMIT'; END IF;
 IF mode<>'inbox' THEN RETURN jsonb_build_object('status',mode,'processed',0,'failed',0); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2.ordinary_chaos_inbox.sweep',0))
 THEN RETURN jsonb_build_object('status','busy','processed',0,'failed',0); END IF;
 FOR u IN
  SELECT p.user_id FROM public.farm_v2_player_state p JOIN public.farm_v2_land l USING(user_id)
  WHERE l.land_id=6 AND l.access_active AND p.chaos_seed_state IS NOT NULL
   AND (p.chaos_seed_state->>'pending' IN('1','2','3')
    OR CASE WHEN p.chaos_seed_state->>'anchorAt' ~ '^[0-9]{1,15}$'
        AND p.chaos_seed_state->>'processedCycle' ~ '^[0-9]{1,12}$'
        THEN (p.chaos_seed_state->>'anchorAt')::numeric
        + 259200000::numeric*((p.chaos_seed_state->>'processedCycle')::numeric+1)<=extract(epoch FROM at_time)*1000
        ELSE false END)
   AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.ordinary_chaos_retry x WHERE x.user_id=p.user_id AND x.retry_after>at_time)
   ORDER BY p.user_id LIMIT p_limit
 LOOP
   BEGIN
     r:=farm_v2_rewards.queue_ordinary_chaos(u);
     IF r->>'status'='inbox' THEN n:=n+1; CONTINUE; END IF;
   EXCEPTION WHEN OTHERS THEN NULL; END;
   INSERT INTO farm_v2_rewards.ordinary_chaos_retry(user_id,retry_after) VALUES(u,at_time+interval '30 minutes')
    ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
   failures:=failures+1;
 END LOOP;
 RETURN jsonb_build_object('status','inbox','processed',n,'failed',failures);
END $sweep$;

CREATE FUNCTION farm_v2_rewards.grant_ordinary_chaos_inbox(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE p public.farm_v2_player_state%ROWTYPE; mail uuid; old_qty bigint; seed jsonb;
BEGIN
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor OR p_asset_key IS DISTINCT FROM 'farm_v2.chaos_seed'
 OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 3
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_CLAIM'; END IF;
 SELECT m.message_id INTO mail FROM core.mail_attachments a
 JOIN farm_v2_rewards.ordinary_chaos_mail m ON m.message_id=a.message_id
 JOIN core.mail_messages e ON e.notification_id=a.message_id JOIN core.users u ON u.id=e.recipient_core_id
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
  AND m.quantity=p_quantity AND m.owner_id=p_actor AND u.auth_user_id=p_actor AND u.status='active'
  AND e.source='farm_v2' AND e.kind='cycle_reward' AND e.source_key=m.source_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_MAIL_NOT_OWNED'; END IF;
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_UNVERIFIED'; END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_actor::text
 AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
 AND wallet_transaction->'assetPlan' IS NOT NULL) THEN RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED'; END IF;
 seed:=p.warehouse_state#>'{seeds,6}';
 IF jsonb_typeof(p.warehouse_state->'seeds') IS DISTINCT FROM 'object'
 OR (seed IS NOT NULL AND (jsonb_typeof(seed)<>'number' OR seed::text !~ '^[0-9]{1,10}$'))
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_WAREHOUSE'; END IF;
 old_qty:=coalesce(seed::text::bigint,0);
 IF old_qty+p_quantity>2147483647 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_OVERFLOW'; END IF;
 INSERT INTO farm_v2_rewards.ordinary_chaos_mail_claim(attachment_id,message_id,owner_id,quantity)
 VALUES(p_attachment,mail,p_actor,p_quantity) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(p.warehouse_state,'{seeds,6}',to_jsonb(old_qty+p_quantity)),
  updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_actor::text;
END $grant$;

CREATE OR REPLACE FUNCTION farm_v2_rewards.inbox_grant(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE v_player public.farm_v2_player_state%ROWTYPE; v_seed_json jsonb; v_existing bigint; v_message uuid;
BEGIN
 -- Core uses one Farm provider; dispatch only attachments bound to the
 -- independent ordinary-cycle ledger. The crystal claim path is unchanged.
 IF EXISTS(SELECT 1 FROM core.mail_attachments a JOIN farm_v2_rewards.ordinary_chaos_mail m USING(message_id)
    WHERE a.id=p_attachment) THEN
   PERFORM farm_v2_rewards.grant_ordinary_chaos_inbox(p_actor,p_attachment,p_asset_key,p_quantity);
   RETURN;
 END IF;
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor
 OR p_asset_key IS NULL OR p_asset_key NOT IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot')
 OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_INVALID_CLAIM'; END IF;
 SELECT m.message_id INTO v_message FROM core.mail_attachments a
 JOIN farm_v2_rewards.chaos_crystal_mail m ON m.message_id=a.message_id
 JOIN farm_v2_rewards.chaos_crystal_cycle c USING(owner_id,cycle_no)
 JOIN core.mail_messages e ON e.notification_id=a.message_id
 JOIN core.users u ON u.id=e.recipient_core_id
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
  AND m.owner_id=p_actor AND u.auth_user_id=p_actor AND u.status='active'
  AND e.source='farm_v2' AND e.kind='cycle_reward' AND e.source_key='chaos-crystal:v1:'||m.cycle_no
  AND p_quantity=CASE p_asset_key WHEN 'farm_v2.chaos_seed' THEN c.chaos_seeds ELSE c.earth_vouchers END;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_ATTACHMENT_NOT_OWNED'; END IF;
 SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_UNVERIFIED_ACTOR'; END IF;
 IF EXISTS (SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_actor::text
 AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
 AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
  RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED';
 END IF;
 INSERT INTO farm_v2_rewards.chaos_crystal_mail_claim(attachment_id,message_id,owner_id,asset_key,quantity)
 VALUES(p_attachment,v_message,p_actor,p_asset_key,p_quantity) ON CONFLICT(attachment_id) DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_asset_key='farm_v2.chaos_seed' THEN
  v_seed_json:=v_player.warehouse_state#>'{seeds,6}';
  IF jsonb_typeof(v_player.warehouse_state->'seeds') IS DISTINCT FROM 'object'
  OR (v_seed_json IS NOT NULL AND (jsonb_typeof(v_seed_json)<>'number' OR v_seed_json::text !~ '^[0-9]{1,10}$'))
  THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_WAREHOUSE'; END IF;
  v_existing:=coalesce(v_seed_json::text::bigint,0);
  IF v_existing+p_quantity>2147483647 THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_SEED_OVERFLOW'; END IF;
  UPDATE public.farm_v2_player_state SET
    warehouse_state=jsonb_set(v_player.warehouse_state,'{seeds,6}',to_jsonb(v_existing+p_quantity)),
    updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_actor::text;
 END IF;
END $grant$;
REVOKE ALL ON FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode(),farm_v2_rewards.ordinary_chaos_legacy_fence(),
 farm_v2_rewards.queue_ordinary_chaos(text),farm_v2_rewards.sweep_ordinary_chaos_inbox(integer),
 farm_v2_rewards.grant_ordinary_chaos_inbox(uuid,uuid,text,integer),farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode(),
 farm_v2_rewards.queue_ordinary_chaos(text),farm_v2_rewards.sweep_ordinary_chaos_inbox(integer) TO farm_v2_runtime;

DO $check$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton AND activated_at IS NULL AND NOT enqueue_enabled)
 OR NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_config WHERE singleton AND activated_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_inbox_config WHERE singleton AND NOT enqueue_enabled) THEN
   RAISE EXCEPTION 'FARM_CHAOS_REHEARSAL_NOT_DORMANT';
 END IF;
 IF EXISTS (SELECT 1 FROM core.mail_messages) OR EXISTS (SELECT 1 FROM core.mail_attachments) THEN
   RAISE EXCEPTION 'FARM_CHAOS_REHEARSAL_MAIL_NOT_EMPTY';
 END IF;
 IF has_table_privilege('farm_v2_runtime','core.mail_messages','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','core.mail_attachments','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('farm_v2_runtime','public.inbox_action(text,uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.inbox_action(text,uuid)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.sweep_ordinary_chaos_inbox(integer)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.sweep_chaos_crystal_inbox(integer)','EXECUTE') THEN
   RAISE EXCEPTION 'FARM_CHAOS_REHEARSAL_ACL_MISMATCH';
 END IF;
END $check$;
DO $qualification$
DECLARE
 q CONSTANT uuid:='6fe24f08-8ad9-41df-a83b-761b2b1ca0f0';
 b CONSTANT uuid:='6fe24f08-8ad9-41df-a83b-761b2b1ca0f1';
 wq uuid;
 mail uuid;
 result jsonb;
 anchor_ms bigint:=floor(extract(epoch FROM (clock_timestamp()-interval '73 hours'))*1000)::bigint;
BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE id IN(q,b))
 OR EXISTS(SELECT 1 FROM core.users WHERE auth_user_id IN(q,b))
 OR EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id IN(q::text,b::text))
 OR EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id IN(q,b)) THEN
   RAISE EXCEPTION 'FARM_CHAOS_FIXTURE_ALREADY_EXISTS';
 END IF;
 INSERT INTO auth.users(id) VALUES(q),(b);
 INSERT INTO core.users(auth_user_id,status) VALUES(q,'active'),(b,'active');
 INSERT INTO core.wallets(user_id) SELECT id FROM core.users WHERE auth_user_id IN(q,b);
 INSERT INTO public.core_wallets(owner_id) VALUES(q),(b);
 SELECT w.id INTO STRICT wq FROM core.wallets w JOIN core.users u ON w.user_id=u.id WHERE u.auth_user_id=q;
 -- Only synthetic test accounting in this abort-only transaction. The maintained qualification RPC reads these original native ledger rows.
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
 SELECT w.id,'paid_crystal','credit',CASE WHEN u.auth_user_id=q THEN 600 ELSE 599 END,'isolated_test','qa-chaos72-credit:'||u.auth_user_id
 FROM core.wallets w JOIN core.users u ON w.user_id=u.id WHERE u.auth_user_id IN(q,b);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,effective_paid_crystals,chaos_seed_state)
 SELECT id::text,'{"firstChaosSeedGranted":true}','{"seeds":{"6":5},"crops":{"6":4}}','{}','{}','{}',
  CASE WHEN id=q THEN 0 ELSE 999 END,
  jsonb_build_object('anchorAt',anchor_ms,'processedCycle',0,'pending',0)
 FROM auth.users WHERE id IN(q,b);
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active) VALUES(q::text,6,'EMPTY',true),(b::text,6,'EMPTY',true);
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=clock_timestamp()-interval '2 hours',enqueue_enabled=true;
 IF public.farm_v2_effective_paid_crystals(q)<>600 OR public.farm_v2_effective_paid_crystals(b)<>599
 OR public.farm_v2_resolve_verified_wallet_owner(q::text) IS DISTINCT FROM q THEN
  RAISE EXCEPTION 'NATIVE_PAID_AUTHORITY_NOT_USED'; END IF;
 IF farm_v2_rewards.queue_ordinary_chaos(b::text)->>'status' IS DISTINCT FROM 'ineligible' THEN
  RAISE EXCEPTION 'BELOW_THRESHOLD_OR_CACHED_BALANCE_BYPASS'; END IF;
 result:=farm_v2_rewards.queue_ordinary_chaos(q::text);
 IF result->>'status' IS DISTINCT FROM 'inbox' OR result->>'queued' IS DISTINCT FROM '1' THEN
  RAISE EXCEPTION 'EXACT_600_DID_NOT_SEND %',result; END IF;
 SELECT m.message_id INTO STRICT mail FROM farm_v2_rewards.ordinary_chaos_mail m WHERE owner_id=q AND cycle_no=1 AND quantity=1;
 IF (SELECT warehouse_state#>>'{seeds,6}' FROM public.farm_v2_player_state WHERE user_id=q::text) IS DISTINCT FROM '5'
 OR farm_v2_rewards.queue_ordinary_chaos(q::text)->>'queued' IS DISTINCT FROM '0' THEN
  RAISE EXCEPTION 'EARLY_CREDIT_OR_DUPLICATE_MAIL'; END IF;
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
 VALUES(wq,'paid_crystal','refund',1,'isolated_test','qa-chaos72-refund:'||q);
 IF public.farm_v2_effective_paid_crystals(q)<>599
 OR farm_v2_rewards.queue_ordinary_chaos(q::text)->>'status' IS DISTINCT FROM 'ineligible' THEN
  RAISE EXCEPTION 'REFUND_DID_NOT_CLOSE_QUALIFICATION'; END IF;
 PERFORM set_config('request.jwt.claim.sub',b::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 IF public.inbox_action('claim',mail)->>'status' IS DISTINCT FROM 'not_found' THEN RAISE EXCEPTION 'CROSS_ACCOUNT_CLAIM'; END IF;
 PERFORM set_config('request.jwt.claim.sub',q::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',q,'role','authenticated')::text,true);
 IF public.inbox_action('claim',mail)->>'status' IS DISTINCT FROM 'claimed' THEN RAISE EXCEPTION 'PREVIOUSLY_EARNED_CLAIM_NOT_PRESERVED'; END IF;
 IF public.inbox_action('claim',mail)->>'status' IS DISTINCT FROM 'claim_not_required'
 OR (SELECT warehouse_state#>>'{seeds,6}' FROM public.farm_v2_player_state WHERE user_id=q::text) IS DISTINCT FROM '6'
 OR (SELECT warehouse_state#>>'{crops,6}' FROM public.farm_v2_player_state WHERE user_id=q::text) IS DISTINCT FROM '4'
 OR (SELECT count(*) FROM farm_v2_rewards.ordinary_chaos_mail_claim WHERE owner_id=q)<>1
 THEN RAISE EXCEPTION 'REPLAY_OR_UNRELATED_STOCK_CHANGE'; END IF;
END $qualification$;
SELECT 'FARM_CHAOS_NEON_72H_600_SEND_CLAIM_REPLAY_PASS' AS proof;
ROLLBACK;
SELECT to_regclass('core.mail_messages') IS NULL
 AND to_regclass('platform.notifications') IS NULL
 AND to_regclass('farm_v2_rewards.ordinary_chaos_inbox_config') IS NULL
 AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id IN ('6fe24f08-8ad9-41df-a83b-761b2b1ca0f0','6fe24f08-8ad9-41df-a83b-761b2b1ca0f1'))
 AND NOT EXISTS(SELECT 1 FROM core.wallet_ledgers WHERE idempotency_key IN ('qa-chaos72-credit:6fe24f08-8ad9-41df-a83b-761b2b1ca0f0','qa-chaos72-credit:6fe24f08-8ad9-41df-a83b-761b2b1ca0f1','qa-chaos72-refund:6fe24f08-8ad9-41df-a83b-761b2b1ca0f0')) AS rolled_back;