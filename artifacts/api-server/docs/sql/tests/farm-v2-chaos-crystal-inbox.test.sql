\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE actor uuid:='00000000-0000-4000-8000-000000000001'; stranger uuid:='00000000-0000-4000-8000-000000000002'; n uuid;
 v_receipt jsonb; w jsonb; ref uuid:=gen_random_uuid();
BEGIN
 INSERT INTO auth.users(id) VALUES(actor),(stranger);
 INSERT INTO core.users(auth_user_id,status) VALUES(actor,'active'),(stranger,'active');
 -- The same owner resolution as production requires an active wallet.
 INSERT INTO public.core_wallets(owner_id) VALUES(actor),(stranger);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state,first_farm_entered_at)
 VALUES(actor::text,'{}','{"seeds":{"6":6},"crops":{"6":4},"workshop":{"pots":[{"species":6,"grade":"天","id":"c","displayed":true}],"materials":{}}}','{}','{}','{}',now()-interval '60 days'),
 (stranger::text,'{}','{"seeds":{"6":8}}','{}','{}','{}',now()-interval '60 days');
 ASSERT farm_v2_rewards.settle_chaos_crystal(actor::text,true)->>'status'='not_active';
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'status'='paused';
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.sweep_chaos_crystal_inbox(integer)','EXECUTE');
 UPDATE farm_v2_rewards.chaos_crystal_config SET activated_at=now()-interval '721 hours';
 -- Old callers asking for immediate delivery cannot change inventory while mail is paused.
 ASSERT (farm_v2_rewards.settle_chaos_crystal(actor::text,true)->>'pendingCycles')::int=1;
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='6' FROM public.farm_v2_player_state WHERE user_id=actor::text);
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=0;
 ASSERT NOT EXISTS (SELECT 1 FROM core.mail_attachments a
 JOIN core.mail_messages m ON m.notification_id=a.message_id
 JOIN core.users u ON u.id=m.recipient_core_id WHERE u.auth_user_id=actor);
 UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=true;
 v_receipt:=farm_v2_rewards.sweep_chaos_crystal_inbox(5);
 ASSERT v_receipt->>'status'='ready' AND v_receipt->>'processed'='1';
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'processed'='0';
 -- Old direct delivery is never recreated as mail, even during a future sweep.
 INSERT INTO farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no,completed_at,grade,chaos_seeds,earth_vouchers)
 VALUES(actor,999,now(),'黃',1,0);
 INSERT INTO farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no,delivered_at) VALUES(actor,999,now());
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'processed'='0';
 ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=actor);
 SELECT message_id INTO STRICT n FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=actor;
 ASSERT (SELECT count(*)=2 AND sum(quantity)=4 FROM core.mail_attachments WHERE message_id=n);
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='6' FROM public.farm_v2_player_state WHERE user_id=actor::text);
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=0;
 PERFORM set_config('request.jwt.claim.sub',stranger::text,true);
 ASSERT public.inbox_action('claim',n)->>'status'='not_found';
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='8' FROM public.farm_v2_player_state WHERE user_id=stranger::text);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 -- A pending workshop recovery compares its saved warehouse snapshot. Wait
 -- for it to finish; neither attachment may be applied or lost meanwhile.
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_transaction)
 VALUES(actor::text,'qa-workshop-pending','WORKSHOP:SYNTHESIZE','PENDING','{"assetPlan":{"expected":"keep"}}');
 v_receipt:=public.inbox_action('claim',n);
 ASSERT v_receipt->>'claimed'='0' AND v_receipt->>'failed'='2';
 ASSERT NOT EXISTS (SELECT 1 FROM core.mail_attachments WHERE message_id=n AND claimed_at IS NOT NULL);
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='6' FROM public.farm_v2_player_state WHERE user_id=actor::text);
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=0;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED'
 WHERE user_id=actor::text AND request_id='qa-workshop-pending';
 -- Two attachments are independent: intentionally make the seed warehouse invalid.
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{seeds,6}','"bad"') WHERE user_id=actor::text;
 v_receipt:=public.inbox_action('claim',n);
 ASSERT v_receipt->>'status'='partial_failure' AND v_receipt->>'claimed'='1' AND v_receipt->>'failed'='1';
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=2;
 ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.chaos_crystal_mail_claim WHERE owner_id=actor);
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{seeds,6}','6') WHERE user_id=actor::text;
 -- Pausing sends does not block a previously earned attachment.
 UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=false;
 ASSERT public.inbox_action('claim',n)->>'status'='claimed';
 ASSERT public.inbox_action('claim',n)->>'status'='claim_not_required';
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=actor::text;
 ASSERT w#>>'{seeds,6}'='8' AND w#>>'{crops,6}'='4';
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=2;
 ASSERT (SELECT count(*)=2 FROM farm_v2_rewards.chaos_crystal_mail_claim WHERE owner_id=actor);
 ASSERT farm_v2_rewards.redeem_earth_pot_voucher(actor::text,ref)->>'status'='redeemed';
 ASSERT farm_v2_rewards.redeem_earth_pot_voucher(actor::text,ref)->>'status'='already_redeemed';
 ASSERT farm_v2_rewards.earth_pot_voucher_quantity(actor)=1;
 ASSERT (SELECT warehouse_state#>>'{workshop,pots,1,grade}'='地' FROM public.farm_v2_player_state WHERE user_id=actor::text);
 -- A temporary inbox failure leaves the earned period intact for retry.
 UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=true;
 UPDATE farm_v2_rewards.chaos_crystal_timer SET settled_at=now()-interval '721 hours',accrued_ms=0 WHERE owner_id=actor;
 UPDATE core.mail_asset_catalog SET max_quantity=1 WHERE asset_key='farm_v2.chaos_seed';
 v_receipt:=farm_v2_rewards.settle_chaos_crystal(actor::text,false);
 ASSERT v_receipt->>'status'='recovery_required' AND v_receipt->>'pendingCycles'='1';
 ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.chaos_crystal_cycle WHERE owner_id=actor AND cycle_no=2);
 ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=actor);
 UPDATE core.mail_asset_catalog SET max_quantity=3 WHERE asset_key='farm_v2.chaos_seed';
 ASSERT farm_v2_rewards.sweep_chaos_crystal_inbox(5)->>'processed'='1';
 ASSERT (SELECT count(*)=2 FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=actor);
 ASSERT (SELECT warehouse_state#>>'{seeds,6}'='8' FROM public.farm_v2_player_state WHERE user_id=actor::text);
END $test$;
ROLLBACK;
