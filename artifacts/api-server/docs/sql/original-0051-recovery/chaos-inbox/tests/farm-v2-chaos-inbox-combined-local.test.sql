BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $proof$
DECLARE u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); regular_id uuid; crystal_id uuid; x jsonb;
BEGIN
 IF current_database()<>'farm_exact_inbox_qa' OR inet_server_addr()<>'127.0.0.1'::inet THEN RAISE EXCEPTION 'LOCAL_QA_ONLY'; END IF;
 INSERT INTO auth.users(id) VALUES(u),(v);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active'),(v,'active');
 INSERT INTO core.wallets(user_id) SELECT id FROM core.users WHERE auth_user_id=u;
 INSERT INTO public.core_wallets(owner_id) VALUES(u),(v);
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
 SELECT w.id,'paid_crystal','credit',600,'isolated_test','fixture:'||p.id FROM core.users p JOIN core.wallets w ON w.user_id=p.id WHERE p.auth_user_id=u;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,first_farm_entered_at,effective_paid_crystals,chaos_seed_state)
 VALUES(u::text,'{"firstChaosSeedGranted":true}',jsonb_build_object('seeds',jsonb_build_object('6',5),'crops',jsonb_build_object('6',4),'workshop',jsonb_build_object('pots',jsonb_build_array(jsonb_build_object('species',6,'grade',chr(22825),'id','c','displayed',true)),'materials','{}'::jsonb)),'{}','{}','{}',now()-interval '60 days',600,jsonb_build_object('anchorAt',floor(extract(epoch from now()-interval '73 hours')*1000)::bigint,'processedCycle',0,'pending',0));
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active) VALUES(u::text,6,'EMPTY',true);
 UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET activated_at=now()-interval '2 hours',enqueue_enabled=true;
 UPDATE farm_v2_rewards.chaos_crystal_config SET activated_at=now()-interval '721 hours';
 UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=true;
 ASSERT farm_v2_rewards.sweep_ordinary_chaos_inbox(5)->>'processed'='1';
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'processed'='1';
 ASSERT farm_v2_rewards.sweep_ordinary_chaos_inbox(5)->>'processed'='0';
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'processed'='0';
 SELECT message_id INTO STRICT regular_id FROM farm_v2_rewards.ordinary_chaos_mail WHERE owner_id=u;
 SELECT message_id INTO STRICT crystal_id FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=u;
 ASSERT regular_id<>crystal_id;
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='5' FROM public.farm_v2_player_state WHERE user_id=u::text);
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(u)=0;
 PERFORM set_config('request.jwt.claim.sub',v::text,true);
 ASSERT public.inbox_action('claim',regular_id)->>'status'='not_found';
 ASSERT public.inbox_action('claim',crystal_id)->>'status'='not_found';
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 ASSERT public.inbox_action('claim',regular_id)->>'status'='claimed';
 ASSERT public.inbox_action('claim',crystal_id)->>'status'='claimed';
 ASSERT public.inbox_action('claim',crystal_id)->>'status'='claim_not_required';
 ASSERT public.inbox_action('claim',regular_id)->>'status'='claim_not_required';
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='8' AND warehouse_state#>>'{crops,6}'='4' FROM public.farm_v2_player_state WHERE user_id=u::text);
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(u)=2;
 ASSERT (SELECT count(*) FROM farm_v2_rewards.ordinary_chaos_mail_claim WHERE owner_id=u)=1;
 ASSERT (SELECT count(*) FROM farm_v2_rewards.chaos_crystal_mail_claim WHERE owner_id=u)=2;
 RAISE NOTICE 'PASS same owner: two exact native sweeps, distinct mail, zero before claim, cross-owner denied, replay produces 1+2 seeds only, earth 2, crops untouched';
END $proof$;
ROLLBACK;
