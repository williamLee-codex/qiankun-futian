-- Requires the fresh loopback Core/Farm test harness and its synthetic paid ledger.
DO $$BEGIN IF current_user<>'farm_mail_qa' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('public.fixture_paid') IS NULL THEN RAISE EXCEPTION 'ISOLATED_FARM_MAIL_TEST_ONLY'; END IF; END$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000011'),('00000000-0000-4000-8000-000000000012'),('00000000-0000-4000-8000-000000000013');
INSERT INTO core.users(auth_user_id,status) SELECT id,'active' FROM auth.users;
INSERT INTO public.fixture_paid SELECT id,CASE WHEN right(id::text,1)='2' THEN 599 ELSE 600 END FROM auth.users;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,effective_paid_crystals,chaos_seed_state)
SELECT id::text,'{"firstChaosSeedGranted":true}','{"seeds":{"6":5}}','{}','{}','{}',600,jsonb_build_object(
 'anchorAt',floor(extract(epoch from statement_timestamp()-interval '290 hours')*1000)::bigint,'processedCycle',2,'pending',1)
FROM auth.users;
INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity)
SELECT id::text,6,'EMPTY',true,0 FROM auth.users;
DO $$BEGIN
 ASSERT farm_v2_rewards.ordinary_chaos_inbox_mode()='legacy', 'initial migration must be dormant';
 ASSERT farm_v2_rewards.queue_ordinary_chaos('00000000-0000-4000-8000-000000000011')->>'status'='legacy';
 ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.ordinary_chaos_mail);
END$$;
UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=now(),enqueue_enabled=true WHERE singleton;
-- Rerouted enqueue failure atomically rolls back the cycle and original pending count.
UPDATE core.mail_asset_catalog SET max_quantity=1 WHERE asset_key='farm_v2.chaos_seed';
DO $failure$
DECLARE actor constant text:='00000000-0000-4000-8000-000000000013';
BEGIN
 BEGIN
   PERFORM farm_v2_rewards.queue_ordinary_chaos(actor);
   RAISE EXCEPTION 'EXPECTED_ENQUEUE_FAILURE';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 ASSERT (SELECT chaos_seed_state->>'pending'='1' AND chaos_seed_state->>'processedCycle'='2'
   AND warehouse_state#>>'{seeds,6}'='5' FROM public.farm_v2_player_state WHERE user_id=actor);
 ASSERT NOT EXISTS (SELECT 1 FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=actor::uuid);
END $failure$;
UPDATE core.mail_asset_catalog SET max_quantity=3 WHERE asset_key='farm_v2.chaos_seed';
DO $$BEGIN
 ASSERT farm_v2_rewards.sweep_ordinary_chaos_inbox(5)->>'processed'='2','offline due players should be sent without visiting Farm';
END$$;
-- Keep the direct route's first settlement scenario isolated from the offline fixture.
-- Retaining the actual sent batch verifies the caller can reconnect without repeats.
DO $verify$
DECLARE a constant text:='00000000-0000-4000-8000-000000000011'; b constant text:='00000000-0000-4000-8000-000000000012';
 old_anchor bigint; outcome jsonb; mail_id uuid;
BEGIN
 SELECT (chaos_seed_state->>'anchorAt')::bigint INTO old_anchor FROM public.farm_v2_player_state WHERE user_id=a;
 ASSERT farm_v2_rewards.queue_ordinary_chaos(b)->>'status'='ineligible','cached paid crystals must not replace Core authority';
 ASSERT (SELECT chaos_seed_state->>'pending'='1' FROM public.farm_v2_player_state WHERE user_id=b);
 outcome:=farm_v2_rewards.queue_ordinary_chaos(a);
 ASSERT outcome->>'status'='inbox' AND outcome->>'queued'='0' AND outcome->>'pendingInbox'='3','offline moved 1 existing plus 2 earned; relogin cannot resend';
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='5' AND chaos_seed_state->>'pending'='0' AND chaos_seed_state->>'processedCycle'='4'
   AND (chaos_seed_state->>'anchorAt')::bigint=old_anchor AND access_state->>'firstChaosSeedGranted'='true' FROM public.farm_v2_player_state WHERE user_id=a);
 outcome:=farm_v2_rewards.queue_ordinary_chaos(a); ASSERT outcome->>'queued'='0' AND outcome->>'pendingInbox'='3';
 -- An additional elapsed cycle while the three-slot Inbox is full is consumed
 -- by the same existing cursor and never counted as an additional attachment.
 UPDATE public.farm_v2_player_state SET chaos_seed_state=jsonb_set(chaos_seed_state,'{anchorAt}',to_jsonb(old_anchor-259200000))
 WHERE user_id=a;
 outcome:=farm_v2_rewards.queue_ordinary_chaos(a);
 ASSERT outcome->>'queued'='0' AND outcome->>'pendingInbox'='3';
 ASSERT (SELECT chaos_seed_state->>'processedCycle'='5' FROM public.farm_v2_player_state WHERE user_id=a);
 ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid);
 SELECT message_id INTO mail_id FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid;
 PERFORM set_config('request.jwt.claim.sub',b,true);
 ASSERT public.inbox_action('claim',mail_id)->>'status' <> 'claimed','another member cannot claim the mail';
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET enqueue_enabled=false;
 ASSERT farm_v2_rewards.ordinary_chaos_inbox_mode()='paused';
 ASSERT farm_v2_rewards.queue_ordinary_chaos(a)->>'status'='paused';
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.grant_ordinary_chaos_inbox(uuid,uuid,text,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.queue_ordinary_chaos(text)','EXECUTE');
END $verify$;

-- The real Farm runtime cannot use an old direct-grant build after activation,
-- even if queuing is paused. The attempted balance+state update is atomic.
GRANT SELECT,UPDATE ON public.farm_v2_player_state TO farm_v2_runtime;
BEGIN;
SET LOCAL ROLE farm_v2_runtime;
DO $$BEGIN
 BEGIN
   UPDATE public.farm_v2_player_state SET chaos_seed_state=jsonb_set(chaos_seed_state,'{processedCycle}','6'),
     warehouse_state=jsonb_set(warehouse_state,'{seeds,6}','100') WHERE user_id='00000000-0000-4000-8000-000000000011';
   RAISE EXCEPTION 'EXPECTED_OLD_BUILD_FENCE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_CHAOS_USE_INBOX' THEN RAISE; END IF; END;
END$$;
ROLLBACK;
