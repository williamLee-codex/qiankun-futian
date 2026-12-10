-- Fresh loopback fixture only. Its clock anchors simulate elapsed 72-hour periods.
DO $$BEGIN IF current_user<>'farm_mail_qa' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('public.fixture_paid') IS NULL THEN RAISE EXCEPTION 'ISOLATED_FARM_MAIL_TEST_ONLY'; END IF; END$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000011'),('00000000-0000-4000-8000-000000000012'),('00000000-0000-4000-8000-000000000013');
INSERT INTO core.users(auth_user_id,status) SELECT id,'active' FROM auth.users;
INSERT INTO public.fixture_paid SELECT id,CASE WHEN right(id::text,1)='2' THEN 599 ELSE 600 END FROM auth.users;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,effective_paid_crystals,chaos_seed_state)
SELECT id::text,'{"firstChaosSeedGranted":true}','{"seeds":{"6":5}}','{}','{}','{}',600,jsonb_build_object(
 'anchorAt',floor(extract(epoch from statement_timestamp()-interval '800 hours')*1000)::bigint,'processedCycle',2,'pending',1)
FROM auth.users;
INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity)
SELECT id::text,6,'EMPTY',true,0 FROM auth.users;
DO $$BEGIN
 ASSERT farm_v2_rewards.ordinary_chaos_inbox_mode()='legacy';
 ASSERT farm_v2_rewards.queue_ordinary_chaos('00000000-0000-4000-8000-000000000011')->>'status'='legacy';
 ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.ordinary_chaos_mail);
END$$;
-- The cycle becoming due at the exact transition belongs to the new rule.
UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=(
 SELECT timestamptz 'epoch'+((chaos_seed_state->>'anchorAt')::bigint+7*259200000::bigint)*interval '1 millisecond'
 FROM public.farm_v2_player_state WHERE user_id='00000000-0000-4000-8000-000000000011'
),enqueue_enabled=true WHERE singleton;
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
DO $verify$
DECLARE a constant text:='00000000-0000-4000-8000-000000000011'; b constant text:='00000000-0000-4000-8000-000000000012';
 old_anchor bigint; outcome jsonb; mail_id uuid;
BEGIN
 SELECT (chaos_seed_state->>'anchorAt')::bigint INTO old_anchor FROM public.farm_v2_player_state WHERE user_id=a;
 ASSERT farm_v2_rewards.sweep_ordinary_chaos_inbox(5)->>'processed'='2';
 outcome:=farm_v2_rewards.queue_ordinary_chaos(a);
 ASSERT outcome->>'pendingInbox'='8', '3 grandfathered in one mail plus five new mails: unread delivery must exceed the old cap';
 ASSERT outcome->>'queued'='0', 'retries do not send again';
 ASSERT (SELECT count(*)=6 FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid);
 ASSERT (SELECT quantity=3 FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid AND cycle_no IS NULL);
 ASSERT (SELECT array_agg(cycle_no ORDER BY cycle_no)=ARRAY[7,8,9,10,11]::bigint[]
   AND bool_and(quantity=1) FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid AND cycle_no IS NOT NULL);
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='5' AND chaos_seed_state->>'pending'='0'
   AND (chaos_seed_state->>'anchorAt')::bigint=old_anchor AND access_state->>'firstChaosSeedGranted'='true'
   FROM public.farm_v2_player_state WHERE user_id=a);
 ASSERT (SELECT chaos_seed_state->>'pending'='1' FROM public.farm_v2_player_state WHERE user_id=b);
 UPDATE public.farm_v2_player_state SET chaos_seed_state=jsonb_set(chaos_seed_state,'{anchorAt}',to_jsonb(old_anchor-259200000))
 WHERE user_id=a;
 outcome:=farm_v2_rewards.queue_ordinary_chaos(a);
 ASSERT outcome->>'queued'='1' AND outcome->>'pendingInbox'='9';
 SELECT message_id INTO mail_id FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=a::uuid AND cycle_no=12;
 PERFORM set_config('request.jwt.claim.sub',b,true);
 ASSERT public.inbox_action('claim',mail_id)->>'status'<>'claimed';
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET enqueue_enabled=false;
 ASSERT farm_v2_rewards.ordinary_chaos_inbox_mode()='paused';
 ASSERT farm_v2_rewards.queue_ordinary_chaos(a)->>'status'='paused';
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.grant_ordinary_chaos_inbox(uuid,uuid,text,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.queue_ordinary_chaos(text)','EXECUTE');
END $verify$;
GRANT SELECT,UPDATE ON public.farm_v2_player_state TO farm_v2_runtime;
BEGIN;
SET LOCAL ROLE farm_v2_runtime;
DO $$BEGIN
 BEGIN
   UPDATE public.farm_v2_player_state SET chaos_seed_state=jsonb_set(chaos_seed_state,'{processedCycle}','13'),
     warehouse_state=jsonb_set(warehouse_state,'{seeds,6}','100') WHERE user_id='00000000-0000-4000-8000-000000000011';
   RAISE EXCEPTION 'EXPECTED_OLD_BUILD_FENCE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_CHAOS_USE_INBOX' THEN RAISE; END IF; END;
END$$;
ROLLBACK;

-- A technical batch limit must not become an entitlement limit after downtime.
DO $long_gap$
DECLARE member constant uuid:='00000000-0000-4000-8000-000000000014';
 anchor bigint:=floor(extract(epoch from statement_timestamp()-interval '2400 hours')*1000)::bigint;
 saved_cutover timestamptz; result jsonb;
BEGIN
 SELECT activated_at INTO saved_cutover FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton;
 INSERT INTO auth.users(id) VALUES(member);
 INSERT INTO core.users(auth_user_id,status) VALUES(member,'active');
 INSERT INTO public.fixture_paid VALUES(member,600);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,effective_paid_crystals,chaos_seed_state)
 VALUES(member::text,'{"firstChaosSeedGranted":true}','{"seeds":{"6":1}}','{}','{}','{}',600,
  jsonb_build_object('anchorAt',anchor,'processedCycle',0,'pending',0));
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity) VALUES(member::text,6,'EMPTY',true,0);
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=timestamptz 'epoch'+(anchor+259200000)*interval '1 millisecond',
   enqueue_enabled=true WHERE singleton;
 result:=farm_v2_rewards.queue_ordinary_chaos(member::text);
 ASSERT result->>'queued'='20' AND result->>'pendingInbox'='20';
 result:=farm_v2_rewards.queue_ordinary_chaos(member::text);
 ASSERT result->>'queued'='13' AND result->>'pendingInbox'='33';
 result:=farm_v2_rewards.queue_ordinary_chaos(member::text);
 ASSERT result->>'queued'='0' AND result->>'pendingInbox'='33';
 ASSERT (SELECT count(*)=33 AND count(DISTINCT m.cycle_no)=33 AND min(m.cycle_no)=1 AND max(m.cycle_no)=33 AND max(m.quantity)=1
  AND bool_and(n.available_at=timestamptz 'epoch'+(anchor+259200000*m.cycle_no)*interval '1 millisecond')
 FROM farm_v2_rewards.ordinary_chaos_mail m JOIN platform.notifications n ON n.id=m.message_id WHERE m.owner_id=member);
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='1' FROM public.farm_v2_player_state WHERE user_id=member::text);
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=saved_cutover,enqueue_enabled=false WHERE singleton;
END $long_gap$;
