\set ON_ERROR_STOP on
BEGIN;
DO $farm_weekly_swap_test$
DECLARE fresh uuid:=gen_random_uuid(); old uuid:=gen_random_uuid(); who uuid;
  k date:=public.farm_v2_task_period('weekly',clock_timestamp()); s jsonb; c integer;
BEGIN
 FOREACH who IN ARRAY ARRAY[fresh,old] LOOP
   INSERT INTO auth.users(id) VALUES(who);
   INSERT INTO core.users(auth_user_id,status) VALUES(who,'active');
   PERFORM public.core_wallet_get_or_create(who);
   INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(who::text,'{}','{}','{}','{}','{}');
   INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
   SELECT who::text,CASE WHEN fixture.e='visit' THEN 'visit' WHEN fixture.e='talisman' THEN 'talisman' ELSE 'mutation' END,
     fixture.e||i,fixture.e,statement_timestamp()
   FROM (VALUES('visit',10),('borrow',5),('feed',5),('talisman',3),('synthesize',1),('assist',10)) fixture(e,n)
   CROSS JOIN LATERAL generate_series(1,fixture.n) i;
 END LOOP;
 INSERT INTO public.farm_v2_task_claim(user_id,period,period_key,task_id,reward) VALUES
   (old::text,'weekly',k,'feed','{"item":"instant_harvest","quantity":3}'),
   (old::text,'weekly',k,'all','{"item":"coins","quantity":50}');
 s:=farm_v2_rewards.recurring_tasks(fresh::text);
 ASSERT s->>'weeklyKey'=k::text AND s#>>'{weekly,2,progress}'='5' AND s#>>'{weekly,6,progress}'='6';
 ASSERT s#>'{weekly,2,reward}'='{"item":"coins","quantity":20}'::jsonb;
 ASSERT s#>'{weekly,6,reward}'='{"item":"instant_harvest","quantity":3}'::jsonb;
 ASSERT s#>>'{weekly,0,reward,item}'='farm_protection_1h' AND s#>>'{weekly,1,reward,item}'='double_harvest'
   AND s#>>'{weekly,3,reward,item}'='random_yellow_pot' AND s#>>'{weekly,4,reward,item}'='spirit_sand'
   AND s#>>'{weekly,5,reward,item}'='jade_marrow';
 ASSERT s#>'{daily,3,reward}'='{"item":"coins","quantity":6}'::jsonb;
 ASSERT farm_v2_rewards.recurring_tasks(fresh::text,'weekly','feed',k-7)->>'status'='period_changed';
 SELECT coin_balance INTO c FROM public.core_wallets WHERE owner_id=fresh;
 ASSERT farm_v2_rewards.recurring_tasks(fresh::text,'weekly','feed',k)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(fresh::text,'weekly','feed',k)->>'status'='already_claimed';
 ASSERT (SELECT coin_balance FROM public.core_wallets WHERE owner_id=fresh)=c+20;
 ASSERT farm_v2_rewards.recurring_tasks(fresh::text,'weekly','all',k)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(fresh::text,'weekly','all',k)->>'status'='already_claimed';
 ASSERT (SELECT coin_balance FROM public.core_wallets WHERE owner_id=fresh)=c+20;
 ASSERT (SELECT count(*)=1 AND sum(amount)=20 AND min(currency)='coin' AND min(reason)='farm_v2_task_reward' FROM public.core_wallet_ledger WHERE owner_id=fresh);
 ASSERT (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=fresh::text AND item_id='instant_harvest')=3;
 ASSERT (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=fresh::text AND source_type='farm_v2_task_reward')=1;
 ASSERT (SELECT reward->>'item'='coins' AND reward->>'quantity'='20' AND reward ? 'transaction' FROM public.farm_v2_task_claim WHERE user_id=fresh::text AND task_id='feed');
 s:=farm_v2_rewards.recurring_tasks(old::text);
 ASSERT s#>'{weekly,2,reward}'='{"item":"instant_harvest","quantity":3}'::jsonb AND s#>>'{weekly,2,claimed}'='true';
 ASSERT s#>'{weekly,6,reward}'='{"item":"coins","quantity":50}'::jsonb AND s#>>'{weekly,6,claimed}'='true';
 SELECT coin_balance INTO c FROM public.core_wallets WHERE owner_id=old;
 ASSERT farm_v2_rewards.recurring_tasks(old::text,'weekly','feed',k)->>'status'='already_claimed';
 ASSERT farm_v2_rewards.recurring_tasks(old::text,'weekly','all',k)->>'status'='already_claimed';
 ASSERT (SELECT coin_balance FROM public.core_wallets WHERE owner_id=old)=c;
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_consumable_ledger WHERE user_id=old::text);
 ASSERT (SELECT count(*) FROM public.farm_v2_task_claim WHERE user_id=old::text)=2;
 ASSERT public.farm_v2_task_period('weekly','2026-12-13T20:59:59Z')='2026-12-07' AND public.farm_v2_task_period('weekly','2026-12-13T21:00:00Z')='2026-12-14';
END $farm_weekly_swap_test$;
ROLLBACK;
