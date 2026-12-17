-- Only a disposable schema mapping; the original enqueue/claim/authorization
-- functions extracted by the runner are installed unchanged below.
CREATE SCHEMA auth;
CREATE SCHEMA core;
CREATE SCHEMA platform;
CREATE SCHEMA farm_v2_rank;
CREATE SCHEMA farm_v2_rewards;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $qa$
 SELECT nullif(current_setting('qa.auth_uid',true),'')::uuid
$qa$;
CREATE TABLE core.users(id uuid PRIMARY KEY,auth_user_id uuid UNIQUE NOT NULL,status text NOT NULL);
CREATE TABLE platform.notifications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,notification_type text NOT NULL,
 source_domain text NOT NULL,title text NOT NULL,message text NOT NULL,status text NOT NULL,
 available_at timestamptz NOT NULL,expires_at timestamptz,read_at timestamptz,deleted_at timestamptz
);
CREATE TABLE core.mail_messages(notification_id uuid PRIMARY KEY,recipient_core_id uuid NOT NULL,
 source text NOT NULL,source_key text NOT NULL,kind text NOT NULL,retention text NOT NULL,signature jsonb NOT NULL,
 UNIQUE(recipient_core_id,source,source_key));
CREATE TABLE core.mail_asset_catalog(asset_key text PRIMARY KEY,allowed_source text NOT NULL,provider text NOT NULL,max_quantity int NOT NULL);
CREATE TABLE core.mail_attachments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),message_id uuid NOT NULL,
 asset_key text NOT NULL,quantity int NOT NULL,claimed_at timestamptz,UNIQUE(message_id,asset_key));
CREATE TABLE core.mail_claim_failures(attachment_id uuid,failure_state text);
CREATE FUNCTION core.inbox_feed(p_owner uuid,p_now timestamptz)
RETURNS TABLE(id uuid,shown_at timestamptz,read_at timestamptz,has_open boolean)
LANGUAGE sql STABLE AS $qa$
 SELECT n.id,n.available_at,n.read_at,EXISTS(SELECT FROM core.mail_attachments a WHERE a.message_id=n.id AND a.claimed_at IS NULL)
 FROM platform.notifications n JOIN core.mail_messages m ON m.notification_id=n.id
 WHERE n.user_id=p_owner AND n.deleted_at IS NULL AND n.available_at<=p_now AND (n.expires_at IS NULL OR n.expires_at>p_now)
$qa$;
CREATE TABLE farm_v2_rank.participants(member_id uuid PRIMARY KEY);
CREATE TABLE farm_v2_rank.control(reward_enabled boolean NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_control(send_enabled boolean NOT NULL,claim_enabled boolean NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_intents(delivery_key text PRIMARY KEY,recipient uuid NOT NULL REFERENCES farm_v2_rank.participants,
 mail_kind text NOT NULL,subject text NOT NULL,body text NOT NULL,bundle jsonb NOT NULL,available_at timestamptz NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_grants(attachment_id uuid PRIMARY KEY REFERENCES core.mail_attachments,
 delivery_key text UNIQUE NOT NULL REFERENCES farm_v2_rank.reward_mail_intents,recipient uuid NOT NULL REFERENCES farm_v2_rank.participants,bundle jsonb NOT NULL);
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\i :mail_original
\ir ../../deploy/farm-v2-api/migrations/terrace-break-common-mail-preflight.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-break-common-mail-v1-up.sql
INSERT INTO farm_v2_rank.control VALUES(true);
INSERT INTO farm_v2_rank.reward_mail_control VALUES(true,true);
INSERT INTO core.mail_asset_catalog VALUES('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1);
INSERT INTO core.users(id,auth_user_id,status) VALUES
('d5300000-0000-4000-8000-000000000001','d5100000-0000-4000-8000-000000000001','active'),
('d5300000-0000-4000-8000-000000000003','d5100000-0000-4000-8000-000000000003','active');
INSERT INTO farm_v2_rank.participants SELECT auth_user_id FROM core.users;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT auth_user_id::text,'{}','{}','{}','{}','{}' FROM core.users;
CREATE FUNCTION public.qa_fail_rank_mail_fruit() RETURNS trigger LANGUAGE plpgsql AS $qa$
BEGIN
 IF NEW.user_id='d5100000-0000-4000-8000-000000000003' AND current_setting('qa.force_mail_failure',true)='1'
 THEN RAISE EXCEPTION 'FORCED_TERRACE_MAIL_ROLLBACK'; END IF;
 RETURN NEW;
END $qa$;
CREATE TRIGGER qa_rank_mail_fruit BEFORE INSERT ON public.farm_v2_terrace_fruit_grants
 FOR EACH ROW EXECUTE FUNCTION public.qa_fail_rank_mail_fruit();
DO $claim$
DECLARE first_payout uuid; next_payout uuid; first_mail uuid; next_mail uuid; r jsonb;
 a uuid:='d5100000-0000-4000-8000-000000000001'; b uuid:='d5100000-0000-4000-8000-000000000003';
BEGIN
 SELECT payout_id INTO STRICT first_payout FROM farm_v2_terrace_sealed_private.rank_receipt WHERE owner_id=a;
 SELECT payout_id INTO STRICT next_payout FROM farm_v2_terrace_sealed_private.rank_receipt WHERE owner_id=b;
 first_mail:=farm_v2_terrace_sealed_private.queue_break_mail_v1(first_payout);
 next_mail:=farm_v2_terrace_sealed_private.queue_break_mail_v1(next_payout);
 IF first_mail IS NULL OR next_mail IS NULL OR
 first_mail IS DISTINCT FROM farm_v2_terrace_sealed_private.queue_break_mail_v1(first_payout)
 OR (SELECT count(*) FROM core.mail_messages)<>2 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards)
 THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_QUEUE_OR_PRECLAIM_VISIBILITY'; END IF;
 PERFORM set_config('qa.auth_uid',b::text,true);
 r:=public.inbox_action('claim',first_mail);
 IF r->>'status' IS DISTINCT FROM 'not_found' THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_WRONG_RECIPIENT'; END IF;
 PERFORM set_config('qa.auth_uid',a::text,true);
 r:=public.inbox_action('claim',first_mail);
 IF (r->>'status',r->>'claimed') IS DISTINCT FROM ('claimed'::text,'1'::text)
 OR (SELECT count(*) FROM farm_v2_terrace_sealed_private.awards WHERE owner_id=a AND tier='X')<>2
 OR NOT EXISTS(SELECT FROM public.farm_v2_terrace_fruit_grants WHERE user_id=a AND (zhu,bodhi,creation)=(60,30,10))
 THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_ATOMIC_CLAIM %',r; END IF;
 r:=public.inbox_action('claim',first_mail);
 IF r->>'status' IS DISTINCT FROM 'claim_not_required' OR
 (SELECT count(*) FROM public.farm_v2_terrace_fruit_grants WHERE user_id=a)<>1
 THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_DUPLICATE_CLAIM'; END IF;
 PERFORM set_config('qa.auth_uid',b::text,true);
 PERFORM set_config('qa.force_mail_failure','1',true);
 r:=public.inbox_action('claim',next_mail);
 IF r->>'status' IS DISTINCT FROM 'partial_failure'
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards WHERE owner_id=b)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants WHERE recipient=b)
 OR EXISTS(SELECT FROM core.mail_attachments WHERE message_id=next_mail AND claimed_at IS NOT NULL)
 THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_ATOMIC_ROLLBACK %',r; END IF;
 PERFORM set_config('qa.force_mail_failure','0',true);
 r:=public.inbox_action('claim',next_mail);
 IF r->>'status' IS DISTINCT FROM 'claimed'
 OR (SELECT count(*) FROM farm_v2_terrace_sealed_private.awards WHERE owner_id=b AND tier='L')<>2
 OR NOT EXISTS(SELECT FROM public.farm_v2_terrace_fruit_grants WHERE user_id=b AND (zhu,bodhi,creation)=(40,20,6))
 THEN RAISE EXCEPTION 'COMMON_INBOX_TERRACE_RETRY %',r; END IF;
END $claim$;
\echo TERRACE_BREAK_SHARED_MAIL_ORIGINAL_CONTRACT_PG16_PASS
\ir ../../deploy/farm-v2-api/migrations/terrace-break-common-mail-worker-v1-up.sql
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $worker$
DECLARE x jsonb;
BEGIN
 x:=public.farm_v2_break_rank_mail_maintenance_v1();
 IF date_trunc('week',(clock_timestamp() AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date='2026-12-14'
  AND x->>'status' IS DISTINCT FROM 'tie_requires_authorized_rule'
 THEN RAISE EXCEPTION 'TERRACE_COMMON_MAIL_WORKER_CLOCK_OR_TIE %',x; END IF;
END $worker$;
RESET SESSION AUTHORIZATION;
\echo TERRACE_COMMON_MAIL_CRON_SCOPE_PG16_PASS
