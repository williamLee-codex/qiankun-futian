-- Run after the isolated original peak-capture contract produces the winners.
\i :common_mail_fixture
ALTER TABLE core.users ADD COLUMN deleted_at timestamptz;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE TABLE public.core_wallets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid UNIQUE NOT NULL REFERENCES auth.users,
 coin_balance int NOT NULL DEFAULT 0,crystal_balance int NOT NULL DEFAULT 0,free_crystal_balance int NOT NULL DEFAULT 0,
 paid_crystal_balance int NOT NULL DEFAULT 0,destiny_ticket_balance int NOT NULL DEFAULT 0,status text NOT NULL DEFAULT 'active',
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(crystal_balance=free_crystal_balance+paid_crystal_balance));
CREATE TABLE public.core_wallet_ledger(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),wallet_id uuid NOT NULL REFERENCES public.core_wallets,
 owner_id uuid NOT NULL REFERENCES auth.users,amount int NOT NULL CHECK(amount>0),currency text NOT NULL,direction text NOT NULL,
 idempotency_key text NOT NULL,reason text,reference_id text,reference_type text,reversal_of uuid,
 free_crystal_amount int NOT NULL,paid_crystal_amount int NOT NULL,UNIQUE(owner_id,idempotency_key));
\ir original-peak-wallet.pg16.sql
\i :coin_tables
ALTER TABLE farm_v2_rank.control ADD COLUMN reward_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE farm_v2_rank.reward_mail_control(send_enabled boolean NOT NULL,claim_enabled boolean NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_intents(delivery_key text PRIMARY KEY,recipient uuid NOT NULL REFERENCES farm_v2_rank.participants,
 mail_kind text NOT NULL,subject text NOT NULL,body text NOT NULL,bundle jsonb NOT NULL,available_at timestamptz NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_grants(attachment_id uuid PRIMARY KEY REFERENCES core.mail_attachments,
 delivery_key text UNIQUE NOT NULL REFERENCES farm_v2_rank.reward_mail_intents,recipient uuid NOT NULL REFERENCES farm_v2_rank.participants,bundle jsonb NOT NULL);
CREATE TABLE farm_v2_rank.reward_mail_rights(delivery_key text NOT NULL REFERENCES farm_v2_rank.reward_mail_grants(delivery_key),recipient uuid NOT NULL REFERENCES farm_v2_rank.participants,
 asset_key text NOT NULL CHECK(asset_key IN('badge','limitedDecoration')),quantity int NOT NULL CHECK(quantity=1),detail jsonb NOT NULL,
 PRIMARY KEY(delivery_key,asset_key));
\i :mail_original
\ir ../../deploy/farm-v2-api/migrations/terrace-break-common-mail-preflight.sql
REVOKE ALL ON FUNCTION public.core_wallet_apply_transaction(uuid,integer,text,text,text,text,text,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
INSERT INTO farm_v2_rank.reward_mail_control VALUES(true,true);
INSERT INTO auth.users(id) SELECT actor FROM peak_fixture;
INSERT INTO core.users(id,auth_user_id,status) SELECT gen_random_uuid(),actor,'active' FROM peak_fixture;
INSERT INTO public.core_wallets(owner_id,coin_balance,crystal_balance,free_crystal_balance,paid_crystal_balance)
 SELECT actor,19,7,0,7 FROM peak_fixture;
INSERT INTO core.mail_asset_catalog VALUES('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1);
CREATE FUNCTION public.qa_fail_peak_mail_final_warehouse() RETURNS trigger LANGUAGE plpgsql AS $qa$
BEGIN
 IF current_setting('qa.fail_peak_mail_at_warehouse',true)='1' THEN RAISE EXCEPTION 'QA_PEAK_WAREHOUSE_ROLLBACK'; END IF;
 RETURN NEW;
END $qa$;
CREATE TRIGGER qa_peak_mail_final_warehouse BEFORE UPDATE ON public.farm_v2_player_state
 FOR EACH ROW EXECUTE FUNCTION public.qa_fail_peak_mail_final_warehouse();
DO $mail$
DECLARE a constant uuid:='d7310000-0000-4000-8000-000000000001'; b constant uuid:='d7310000-0000-4000-8000-000000000002';
 first_key text:='farm_v2.peak:farm_complete:'||b::text; second_key text:='farm_v2.peak:divine_plants:'||b::text;
 first_mail uuid; second_mail uuid; r jsonb; old_state jsonb; w jsonb;
BEGIN
 IF encode(sha256(convert_to(pg_get_functiondef('public.core_wallet_apply_transaction(uuid,integer,text,text,text,text,text,text,uuid)'::regprocedure),'UTF8')),'hex')
 IS DISTINCT FROM '12607c6fb003e054891f24630d27c792b493b362788ba0e1250a6645abbf3ef0'
 THEN RAISE EXCEPTION 'PEAK_ORIGINAL_CORE_WALLET_DRIFT'; END IF;
 IF farm_v2_rank.queue_frozen_reward_mail(first_key) IS NOT NULL
 THEN RAISE EXCEPTION 'PEAK_MAIL_REWARD_GATE_BYPASSED'; END IF;
 UPDATE farm_v2_rank.control SET reward_enabled=true;
 IF farm_v2_rank.queue_frozen_reward_mail('farm_v2.peak:divine_plants:'||a::text) IS NOT NULL
 THEN RAISE EXCEPTION 'PEAK_MAIL_UNOPTED_TEST_MEMBER'; END IF;
 first_mail:=farm_v2_rank.queue_frozen_reward_mail(first_key);
 second_mail:=farm_v2_rank.queue_frozen_reward_mail(second_key);
 IF first_mail IS NULL OR second_mail IS NULL OR first_mail=second_mail
 OR first_mail IS DISTINCT FROM farm_v2_rank.queue_frozen_reward_mail(first_key)
 OR (SELECT count(*) FROM core.mail_messages)<>2
 OR EXISTS(SELECT FROM public.core_wallet_ledger)
 OR EXISTS(SELECT FROM farm_v2_bank.ledger)
 THEN RAISE EXCEPTION 'PEAK_OUTBOX_REPLAY_OR_EARLY_CREDIT'; END IF;
 PERFORM set_config('qa.auth_uid',a::text,true);
 IF public.inbox_action('claim',first_mail)->>'status' IS DISTINCT FROM 'not_found'
 THEN RAISE EXCEPTION 'PEAK_MAIL_WRONG_RECIPIENT'; END IF;
 PERFORM set_config('qa.auth_uid',b::text,true);
 r:=public.inbox_action('claim',first_mail);
 IF r->>'status' IS DISTINCT FROM 'claimed'
 OR NOT EXISTS(SELECT FROM farm_v2_bank.wallets WHERE user_id=b AND balance=300)
 OR NOT EXISTS(SELECT FROM public.core_wallets WHERE owner_id=b AND (coin_balance,free_crystal_balance,paid_crystal_balance)=(19,5,7))
 OR (SELECT count(*) FROM farm_v2_rank.reward_mail_rights WHERE recipient=b)<>2
 THEN RAISE EXCEPTION 'PEAK_MAIL_FIRST_AWARD_MISMATCH: %',r; END IF;
 IF public.inbox_action('claim',first_mail)->>'status' IS DISTINCT FROM 'claim_not_required'
 OR (SELECT count(*) FROM public.core_wallet_ledger)<>1
 OR (SELECT count(*) FROM farm_v2_bank.ledger)<>1
 THEN RAISE EXCEPTION 'PEAK_MAIL_DUPLICATE_CREDIT'; END IF;
 SELECT warehouse_state INTO old_state FROM public.farm_v2_player_state WHERE user_id=b::text;
 PERFORM set_config('qa.fail_peak_mail_at_warehouse','1',true);
 r:=public.inbox_action('claim',second_mail);
 IF r->>'status' IS DISTINCT FROM 'partial_failure'
 OR EXISTS(SELECT FROM core.mail_attachments WHERE message_id=second_mail AND claimed_at IS NOT NULL)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants WHERE delivery_key=second_key)
 OR (SELECT count(*) FROM public.core_wallet_ledger)<>1
 OR (SELECT count(*) FROM farm_v2_bank.ledger)<>1
 OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=b::text) IS DISTINCT FROM old_state
 THEN RAISE EXCEPTION 'PEAK_MAIL_LATE_ROLLBACK_FAILED: %',r; END IF;
 PERFORM set_config('qa.fail_peak_mail_at_warehouse','0',true);
 r:=public.inbox_action('claim',second_mail);
 SELECT warehouse_state INTO strict w FROM public.farm_v2_player_state WHERE user_id=b::text;
 IF r->>'status' IS DISTINCT FROM 'claimed'
 OR (SELECT count(*) FROM farm_v2_rank.reward_mail_grants WHERE recipient=b)<>2
 OR (SELECT count(*) FROM farm_v2_rank.reward_mail_rights WHERE recipient=b)<>4
 OR NOT EXISTS(SELECT FROM public.core_wallets WHERE owner_id=b AND (coin_balance,free_crystal_balance,paid_crystal_balance)=(19,10,7))
 OR NOT EXISTS(SELECT FROM farm_v2_bank.wallets WHERE user_id=b AND balance=600)
 OR w#>>'{workshop,materials,蘊靈砂}' IS DISTINCT FROM '20'
 OR w#>>'{workshop,materials,九霄玉髓}' IS DISTINCT FROM '20'
 OR w#>>'{workshop,limitedDecor,0,name}' IS DISTINCT FROM '乾坤豐穰鼎'
 OR w#>>'{workshop,limitedDecor,1,name}' IS DISTINCT FROM '六靈造化樹'
 OR w#>'{workshop,pots}' IS DISTINCT FROM old_state#>'{workshop,pots}'
 THEN RAISE EXCEPTION 'PEAK_MAIL_ATOMIC_ASSETS_OR_RETRY: %',r; END IF;
END $mail$;
SELECT 'FARM_PEAK_SHARED_MAIL_NATIVE_ASSETS_ATOMIC_PG16_PASS';
