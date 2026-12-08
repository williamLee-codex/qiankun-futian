-- Only in the isolated Farm database. No fixtures or receipts persist.
BEGIN;
DO $test$
DECLARE u uuid:=gen_random_uuid(); w date; d date; s jsonb; first_expiry timestamptz; second_expiry timestamptz; caught boolean:=false;
BEGIN
 INSERT INTO auth.users(id) VALUES(u);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active');
 PERFORM public.core_wallet_get_or_create(u);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u::text,'{}','{"crops":{},"seeds":{}}','{}','{}','{}');
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
 VALUES(u::text,'farm_protection_1h',2),(u::text,'double_harvest',1),(u::text,'instant_harvest',1);
 w:=public.farm_v2_task_period('weekly',clock_timestamp()); d:=public.farm_v2_task_period('daily',clock_timestamp());
 ASSERT NOT farm_v2_rewards.talisman_protection_active(u::text);
 ASSERT NOT has_table_privilege('farm_v2_runtime','public.farm_v2_consumable_ledger','INSERT,UPDATE,DELETE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.consume_talisman(text,text,text,integer)','EXECUTE');
 -- A valid-looking use cannot debit without the same server-owned transaction, nor count on rollback.
 BEGIN
   PERFORM farm_v2_rewards.consume_talisman(u::text,'fake','instant_harvest',1);
 EXCEPTION WHEN raise_exception THEN caught:=SQLERRM='FARM_TALISMAN_MUTATION_REQUIRED'; END;
 ASSERT caught;
 BEGIN
   INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,'rolled','TALISMAN:instant_harvest:1');
   PERFORM farm_v2_rewards.consume_talisman(u::text,'rolled','instant_harvest',1);
   UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true,"creditedQuantity":7}'
   WHERE user_id=u::text AND request_id='rolled';
   RAISE EXCEPTION 'test_rollback';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='test_rollback'; END;
 ASSERT (SELECT quantity=1 FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='instant_harvest');
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u::text);
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES
  (u::text,'p1','TALISMAN:farm_protection_1h:all'),(u::text,'p2','TALISMAN:farm_protection_1h:all'),
  (u::text,'i1','TALISMAN:instant_harvest:1');
 first_expiry:=(farm_v2_rewards.consume_talisman(u::text,'p1','farm_protection_1h',NULL)->>'protectionExpiresAt')::timestamptz;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true}' WHERE user_id=u::text AND request_id='p1';
 second_expiry:=(farm_v2_rewards.consume_talisman(u::text,'p2','farm_protection_1h',NULL)->>'protectionExpiresAt')::timestamptz;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true}' WHERE user_id=u::text AND request_id='p2';
 ASSERT second_expiry-first_expiry=interval '1 hour';
 ASSERT farm_v2_rewards.talisman_protection_active(u::text);
 PERFORM farm_v2_rewards.consume_talisman(u::text,'i1','instant_harvest',1);
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true,"creditedQuantity":7}'
 WHERE user_id=u::text AND request_id='i1';
 UPDATE public.farm_v2_mutation SET updated_at=clock_timestamp() WHERE user_id=u::text AND request_id='i1';
 s:=farm_v2_rewards.recurring_tasks(u::text);
 ASSERT s#>>'{weekly,3,progress}'='3' AND s#>>'{weekly,3,eligible}'='true';
 ASSERT s#>>'{daily,1,progress}'='1';
 ASSERT (SELECT count(*)=3 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND source_type='talisman_use');
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','talisman',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','talisman',w)->>'status'='already_claimed';
 ASSERT (SELECT jsonb_array_length(warehouse_state#>'{workshop,pots}')=2 FROM public.farm_v2_player_state WHERE user_id=u::text);
 -- Fourth genuine use is debited, but does not push weekly progress over three.
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,'d1','TALISMAN:double_harvest:1');
 PERFORM farm_v2_rewards.consume_talisman(u::text,'d1','double_harvest',1);
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true,"creditedQuantity":35}'
 WHERE user_id=u::text AND request_id='d1';
 ASSERT farm_v2_rewards.recurring_tasks(u::text)#>>'{weekly,3,progress}'='3';
 ASSERT (SELECT quantity=0 FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='double_harvest');
 caught:=false;
 BEGIN
   PERFORM farm_v2_rewards.consume_talisman(u::text,'d1','double_harvest',1);
 EXCEPTION WHEN raise_exception THEN caught:=SQLERRM='FARM_TALISMAN_MUTATION_REQUIRED'; END;
 ASSERT caught;
 ASSERT (SELECT count(*)=1 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND item_id='double_harvest' AND source_type='talisman_use');
 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 SELECT u::text,'mutation',e.kind||n,e.kind,clock_timestamp()
 FROM (VALUES ('visit',10),('borrow',5),('feed',5),('synthesize',1),('assist',10)) e(kind,target)
 CROSS JOIN LATERAL generate_series(1,e.target)n;
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','all',w-7)->>'status'='period_changed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','all',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','all',w)->>'status'='already_claimed';
 ASSERT (SELECT count(*)=1 AND sum(amount)=50 AND min(currency)='coin' AND min(reason)='farm_v2_task_reward'
 FROM public.core_wallet_ledger WHERE owner_id=u);
END $test$;
ROLLBACK;
