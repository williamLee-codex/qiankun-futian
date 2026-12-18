\set ON_ERROR_STOP 1
-- Run only against a separately authorized disposable Peak Neon test branch,
-- as its owner. Required psql variable: qa_actor (existing initialized,
-- test-classified account). Never use live auth.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL statement_timeout='75s';
SET LOCAL lock_timeout='2500ms';
SELECT set_config('peak_test.project','cool-heart-51218275',true),
       set_config('peak_test.branch','br-billowing-star-bi0jjh9p',true),
       set_config('peak_test.database','neondb',true),
       set_config('peak_test.actor', :'qa_actor', true) \gset

DO $setup$
DECLARE actor uuid:=current_setting('peak_test.actor')::uuid;
        cap text:='farm_complete'; k text:='farm_v2.peak:'||cap||':'||actor;
        score bigint; award jsonb; vault jsonb; n integer; core_cash record;
BEGIN
 IF current_setting('neon.project_id',true) IS DISTINCT FROM current_setting('peak_test.project')
 OR current_setting('neon.branch_id',true) IS DISTINCT FROM current_setting('peak_test.branch')
 OR current_database() IS DISTINCT FROM current_setting('peak_test.database')
 OR nullif(current_setting('neon.project_id',true),'') IS NULL
 OR nullif(current_setting('neon.branch_id',true),'') IS NULL
 OR current_user<>session_user OR session_user IS DISTINCT FROM 'neondb_owner'
 OR NOT EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
 THEN RAISE EXCEPTION 'PEAK_QA_NOT_THE_NAMED_NEON_OWNER_SESSION'; END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17525)
 OR NOT pg_try_advisory_xact_lock(1712211002,17408)
 THEN RAISE EXCEPTION 'PEAK_QA_EXISTING_WORKER_ACTIVE'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=actor AND is_test)
 OR NOT EXISTS(SELECT FROM core.users WHERE auth_user_id=actor AND status='active')
 OR public.farm_v2_resolve_verified_wallet_owner(actor::text) IS DISTINCT FROM actor
 THEN RAISE EXCEPTION 'PEAK_QA_TEST_ACCOUNT_NOT_INITIALIZED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control
  WHERE NOT send_enabled AND NOT claim_enabled AND NOT peak_send_enabled AND NOT peak_claim_enabled)
 OR EXISTS(SELECT FROM farm_v2_rank.achievements a WHERE a.member_id=actor AND a.achievement_key=cap)
 OR EXISTS(SELECT FROM farm_v2_rank.achievement_facts a WHERE a.member_id=actor AND a.achievement_key=cap)
 OR EXISTS(SELECT FROM farm_v2_rank.test_achievement_eligibility a WHERE a.member_id=actor AND a.achievement_key=cap)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=k)
 OR EXISTS(SELECT FROM farm_v2_rank.achievements a WHERE NOT EXISTS (
   SELECT FROM farm_v2_rank.reward_mail_intents m
   WHERE m.delivery_key='farm_v2.peak:'||a.achievement_key||':'||a.member_id))
 THEN RAISE EXCEPTION 'PEAK_QA_REQUIRES_CLOSED_POLICY_AND_UNUSED_TEST_FIXTURE'; END IF;
 IF NOT has_function_privilege('farm_v2_runtime','public.farm_v2_rank_mail_maintenance()','execute')
 OR has_function_privilege('authenticated','public.farm_v2_rank_mail_maintenance()','execute')
 OR has_function_privilege('authenticated','farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)','execute')
 OR NOT has_function_privilege('authenticated','public.inbox_action(text,uuid)','execute')
 THEN RAISE EXCEPTION 'PEAK_QA_INVALID_NATIVE_PRIVILEGES'; END IF;
 -- Confirm known release logic; do not execute synthetic permit writes or impersonate service roles.
 IF encode(sha256(convert_to(replace(pg_get_functiondef('public.farm_v2_note_peak_state(uuid,text,text)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
 IS DISTINCT FROM '2867bc16641e92362c74ca75832f4d630b5cc015818411449e813ffe47c88f26'
 THEN RAISE EXCEPTION 'PEAK_QA_UNKNOWN_CAPTURE_CODE'; END IF;
 IF EXISTS(SELECT FROM (VALUES
   ('public.farm_v2_rank_mail_maintenance()'::regprocedure,'adb06199988a19b43854d9ea14dfee59cba07e479c60ec47409adee09fab28f4'),
   ('farm_v2_rank.queue_frozen_reward_mail(text)'::regprocedure,'5a5b37649fe82ea991e2ff5fbff78b7e5edd3dc0c2ef360e9274d8ab274a24cf'),
   ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)'::regprocedure,'18fb45e4d67c4be618a7d0230886af0c067d4f949615f3605c2e0562c6f7beb5'),
   ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)'::regprocedure,'8ed810de4b18822cdc3a0ecfb95e65f88e27d4ef5d08de7594519f0fce8caa40')
 ) AS expected(fn,sha) JOIN pg_proc p ON p.oid=expected.fn
 WHERE encode(sha256(convert_to(replace(p.prosrc,E'\r\n',E'\n'),'UTF8')),'hex') IS DISTINCT FROM expected.sha)
 THEN RAISE EXCEPTION 'PEAK_QA_WRONG_SCOPED_NATIVE_MAIL_VERSION'; END IF;
 -- Supply only the named actor's missing game fixture, not a wallet, session or permit.
 UPDATE public.farm_v2_land SET access_active=true WHERE user_id=actor::text AND land_id BETWEEN 1 AND 6;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>6 OR NOT EXISTS(SELECT FROM farm_v2_rank.peak_qualified_sources(actor,0) AS source(key) WHERE source.key=cap)
 THEN RAISE EXCEPTION 'PEAK_QA_NO_NATIVE_FARM_COMPLETE_QUALIFICATION'; END IF;
 UPDATE farm_v2_rank.control SET scoring_enabled=true;
 IF NOT farm_v2_rank.record_achievement(actor,cap,'neon-rollback-peak:'||actor) OR
 EXISTS(SELECT FROM farm_v2_rank.achievements WHERE member_id=actor AND achievement_key=cap)
 THEN RAISE EXCEPTION 'PEAK_QA_TEST_CLASSIFICATION_OR_FACT_WRONG'; END IF;
 score:=farm_v2_rank.set_test_achievement_entry(actor,cap,true);
 IF score IS NULL OR score<1 OR score IS DISTINCT FROM farm_v2_rank.set_test_achievement_entry(actor,cap,true)
 OR farm_v2_rank.record_achievement(actor,cap,'neon-rollback-peak:'||actor)
 THEN RAISE EXCEPTION 'PEAK_QA_RANK_RETRY_OR_OPTIN_FAILED'; END IF;
 award:=farm_v2_rank.peak_award_plan(cap,score);
 SELECT warehouse_state INTO STRICT vault FROM public.farm_v2_player_state WHERE user_id=actor::text;
 SELECT coin_balance,free_crystal_balance,paid_crystal_balance INTO STRICT core_cash
 FROM public.core_wallets WHERE owner_id=actor;
 PERFORM set_config('peak_test.balance_before',coalesce((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=actor),0)::text,true);
 PERFORM set_config('peak_test.core_before',row_to_json(core_cash)::text,true);
 PERFORM set_config('peak_test.vault_before',vault::text,true);
 PERFORM set_config('peak_test.award',award::text,true);
 UPDATE farm_v2_rank.reward_mail_control SET peak_send_enabled=true, peak_claim_enabled=true;
END $setup$;

DO $delivery$
DECLARE actor uuid:=current_setting('peak_test.actor')::uuid;
        k text:='farm_v2.peak:farm_complete:'||actor;
        r jsonb; mail uuid;
BEGIN
 r:=public.farm_v2_rank_mail_maintenance();
 IF (r->>'queued')::int IS DISTINCT FROM 1 OR (r->>'failed')::int IS DISTINCT FROM 0
 OR (r->>'registered')::int IS DISTINCT FROM 0 OR (r->>'finalized')::int IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'PEAK_QA_NATIVE_MAIL_FAILED %',r; END IF;
 r:=public.farm_v2_rank_mail_maintenance();
 IF (r->>'queued')::int IS DISTINCT FROM 0 OR (r->>'failed')::int IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'PEAK_QA_DUPLICATE_MAIL %',r; END IF;
 SELECT notification_id INTO STRICT mail FROM core.mail_messages
  WHERE source='farm_v2' AND source_key=k AND kind='achievement_reward';
 IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=k AND recipient=actor
  AND bundle=jsonb_build_object('source','peak','award',current_setting('peak_test.award')::jsonb))
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants WHERE delivery_key=k)
 OR coalesce((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=actor),0)
    IS DISTINCT FROM current_setting('peak_test.balance_before')::int
 THEN RAISE EXCEPTION 'PEAK_QA_FROZEN_INTENT_OR_EARLY_CREDIT'; END IF;
 PERFORM set_config('peak_test.mail',mail::text,true);
 -- Stop sending, but test that an already-issued Peak attachment stays claimable.
 UPDATE farm_v2_rank.reward_mail_control SET peak_send_enabled=false;
END $delivery$;

-- Neon owner emulates only the synthetic session _inside the rolled-back test_;
-- use the actual SQL role/function, not a role/password or JWT bypass in live code.
SELECT set_config('request.jwt.claim.sub',current_setting('peak_test.actor'),true),
       set_config('request.jwt.claims',json_build_object('sub',current_setting('peak_test.actor'),'role','authenticated')::text,true) \gset
SET LOCAL ROLE authenticated;
DO $claim$
DECLARE mail uuid:=current_setting('peak_test.mail')::uuid; r jsonb;
BEGIN
 IF auth.uid() IS DISTINCT FROM current_setting('peak_test.actor')::uuid
 THEN RAISE EXCEPTION 'PEAK_QA_AUTH_CONTEXT_NOT_RECOGNIZED'; END IF;
 r:=public.inbox_action('claim',mail);
 IF r->>'status' IS DISTINCT FROM 'claimed' OR (r->>'claimed')::int IS DISTINCT FROM 1
 THEN RAISE EXCEPTION 'PEAK_QA_CLAIM_FAILED %',r; END IF;
 r:=public.inbox_action('claim',mail);
 IF r->>'status' IS DISTINCT FROM 'claim_not_required'
 THEN RAISE EXCEPTION 'PEAK_QA_DUPLICATE_CLAIM %',r; END IF;
END $claim$;
RESET ROLE;

DO $receipt$
DECLARE actor uuid:=current_setting('peak_test.actor')::uuid;
        mail uuid:=current_setting('peak_test.mail')::uuid;
        k text:='farm_v2.peak:farm_complete:'||actor;
        award jsonb:=current_setting('peak_test.award')::jsonb;
        before_wallet jsonb:=current_setting('peak_test.core_before')::jsonb;
        before_vault jsonb:=current_setting('peak_test.vault_before')::jsonb;
        vault jsonb; expected_rights int; receipt uuid;
BEGIN
 SELECT id INTO STRICT receipt FROM core.mail_attachments WHERE message_id=mail AND claimed_at IS NOT NULL;
 IF (SELECT count(*) FROM farm_v2_rank.reward_mail_grants
     WHERE delivery_key=k AND recipient=actor AND attachment_id=receipt)<>1
 OR (SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=actor AND reference=k AND direction='credit')<>1
 OR (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=actor) IS DISTINCT FROM
    current_setting('peak_test.balance_before')::int+(award#>>'{resources,coins}')::int
 OR NOT EXISTS(SELECT FROM public.core_wallets WHERE owner_id=actor
   AND coin_balance=(before_wallet->>'coin_balance')::int
   AND paid_crystal_balance=(before_wallet->>'paid_crystal_balance')::int
   AND free_crystal_balance=(before_wallet->>'free_crystal_balance')::int+(award#>>'{resources,crystals}')::int)
 THEN RAISE EXCEPTION 'PEAK_QA_RECEIPT_OR_ASSET_MISMATCH'; END IF;
 SELECT warehouse_state INTO STRICT vault FROM public.farm_v2_player_state WHERE user_id=actor::text;
 expected_rights:=CASE WHEN award->>'decoration' IS NULL THEN 1 ELSE 2 END;
 IF (SELECT count(*) FROM farm_v2_rank.reward_mail_rights WHERE delivery_key=k AND recipient=actor)<>expected_rights
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_rights WHERE delivery_key=k AND recipient=actor
  AND asset_key='badge' AND quantity=1 AND detail=award->'badge')
 OR (expected_rights=2 AND NOT EXISTS(SELECT FROM jsonb_array_elements(vault#>'{workshop,limitedDecor}') d
  WHERE d->>'id'='rank-mail:'||receipt AND d->>'name'=award#>>'{decoration,label}'))
 OR vault#>'{workshop,pots}' IS DISTINCT FROM before_vault#>'{workshop,pots}'
 OR coalesce((vault#>>'{workshop,materials,蘊靈砂}')::int,0) IS DISTINCT FROM
    coalesce((before_vault#>>'{workshop,materials,蘊靈砂}')::int,0)+(award#>>'{resources,spiritSand}')::int
 OR coalesce((vault#>>'{workshop,materials,九霄玉髓}')::int,0) IS DISTINCT FROM
    coalesce((before_vault#>>'{workshop,materials,九霄玉髓}')::int,0)+(award#>>'{resources,jade}')::int
 THEN RAISE EXCEPTION 'PEAK_QA_NATIVE_BADGE_OR_WAREHOUSE_MISMATCH'; END IF;
END $receipt$;
ROLLBACK;
SELECT 'PEAK_NEON_NATIVE_SETTLEMENT_INBOX_CLAIM_ROLLED_BACK' AS result;
