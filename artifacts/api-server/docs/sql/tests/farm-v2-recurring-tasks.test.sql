-- Run only in the disposable Farm V2 acceptance database.
BEGIN;
DO $test$
DECLARE
 u uuid:=gen_random_uuid(); friend uuid:=gen_random_uuid(); s jsonb; d date; w date;
BEGIN
 ASSERT public.farm_v2_task_period('daily','2026-12-06 20:59:59+00')='2026-12-06'::date;
 ASSERT public.farm_v2_task_period('daily','2026-12-06 21:00:00+00')='2026-12-07'::date;
 ASSERT public.farm_v2_task_period('weekly','2026-12-06 20:59:59+00')='2026-11-30'::date;
 ASSERT public.farm_v2_task_period('weekly','2026-12-06 21:00:00+00')='2026-12-07'::date;
 ASSERT NOT has_table_privilege('farm_v2_runtime','public.farm_v2_task_event','INSERT');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.recurring_tasks(text,text,text,date)','EXECUTE');
 INSERT INTO auth.users(id) VALUES(u),(friend);
 PERFORM public.core_wallet_get_or_create(u);
 PERFORM public.core_wallet_get_or_create(friend);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT x::text,'{}','{"crops":{},"seeds":{}}','{}','{}','{}' FROM unnest(ARRAY[u,friend]) x;
 d:=public.farm_v2_task_period('daily',statement_timestamp()); w:=public.farm_v2_task_period('weekly',statement_timestamp());
 s:=farm_v2_rewards.recurring_tasks(u::text);
 ASSERT jsonb_array_length(s->'daily')=4 AND jsonb_array_length(s->'weekly')=7;
 ASSERT s->>'hasUnclaimed'='false';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','plant',d)->>'status'='locked';
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response) VALUES
 (u::text,'s','SOW:1','PENDING','{"land":{"plantedQuantity":20}}'),
 (u::text,'h','HARVEST:1','COMPLETED','{"creditedQuantity":20}'),
 (u::text,'e','crop-exchange:1:60','COMPLETED','{"cropsConsumed":60}'),
 (u::text,'b-fail','FRIEND:BORROW:'||friend||':2','COMPLETED','{"successful":false}'),
 (u::text,'a','FRIEND:ASSIST:'||friend||':2','COMPLETED','{"successful":true}'),
 (u::text,'f','WORKSHOP:{"kind":"feedPet"}','COMPLETED','{}'),
 (u::text,'p','WORKSHOP:{"kind":"synthesize"}','COMPLETED','{}'),
 (u::text,'z','WORKSHOP:{"kind":"useItem"}','COMPLETED','{}');
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u::text AND event_id='s');
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u::text AND request_id='s';
 UPDATE public.farm_v2_mutation SET updated_at=clock_timestamp() WHERE user_id=u::text AND request_id='s';
 ASSERT (SELECT count(*)=6 FROM public.farm_v2_task_event WHERE user_id=u::text);
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=friend::text);
 s:=farm_v2_rewards.recurring_tasks(u::text);
 ASSERT s#>>'{daily,3,eligible}'='true' AND s#>>'{weekly,1,progress}'='0' AND s#>>'{weekly,5,progress}'='1';
 ASSERT s#>>'{weekly,3,available}'='false' AND s#>>'{weekly,6,eligible}'='false';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','plant',d-1)->>'status'='period_changed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','plant',d)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','plant',d)->>'status'='already_claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','harvest',d)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','trade',d)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'daily','all',d)->>'status'='claimed';
 ASSERT (SELECT count(*)=4 AND sum(amount)=15 AND bool_and(currency='coin' AND reason='farm_v2_task_reward') FROM public.core_wallet_ledger WHERE owner_id=u);
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','synthesize',w-7)->>'status'='period_changed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','synthesize',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','synthesize',w)->>'status'='already_claimed';
 ASSERT (SELECT warehouse_state#>>'{workshop,materials,蘊靈砂}'='3' FROM public.farm_v2_player_state WHERE user_id=u::text);
 -- A denied/non-friend visit or a repeated visit ID must not count.
 ASSERT NOT farm_v2_rewards.recurring_task_visit(u::text,u::text,gen_random_uuid());
 ASSERT NOT farm_v2_rewards.recurring_task_visit(u::text,friend::text,gen_random_uuid());
 INSERT INTO public.platform_friendships(user_a_id,user_b_id,status) VALUES(u,friend,'active');
 FOR i IN 1..10 LOOP
   DECLARE v uuid:=gen_random_uuid();
   BEGIN
     ASSERT farm_v2_rewards.recurring_task_visit(u::text,friend::text,v);
     ASSERT NOT farm_v2_rewards.recurring_task_visit(u::text,friend::text,v);
   END;
 END LOOP;
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response)
 SELECT u::text,'borrow-'||n,'FRIEND:BORROW:'||friend||':2','COMPLETED','{"successful":true}'::jsonb FROM generate_series(1,5)n
 UNION ALL SELECT u::text,'assist-'||n,'FRIEND:ASSIST:'||friend||':2','COMPLETED','{"successful":true}'::jsonb FROM generate_series(1,9)n
 UNION ALL SELECT u::text,'feed-'||n,'WORKSHOP:{"kind":"feedPet"}','COMPLETED','{}'::jsonb FROM generate_series(1,4)n;
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response,created_at)
 VALUES (u::text,'last-week','FRIEND:BORROW:'||friend||':2','COMPLETED','{"successful":true}',statement_timestamp()-interval '7 days');
 s:=farm_v2_rewards.recurring_tasks(u::text);
 ASSERT s#>>'{weekly,0,progress}'='10' AND s#>>'{weekly,1,progress}'='5';
 ASSERT s#>>'{weekly,2,progress}'='5' AND s#>>'{weekly,5,progress}'='10';
 ASSERT s#>>'{weekly,6,progress}'='5' AND s#>>'{weekly,6,eligible}'='false';
 s:=farm_v2_rewards.recurring_tasks(u::text,'weekly','visit',w);
 ASSERT s->>'status'='claimed' AND s#>>'{weekly,0,claimed}'='true';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','borrow',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','feed',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','assist',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','talisman',w)->>'status'='locked';
 ASSERT farm_v2_rewards.recurring_tasks(u::text,'weekly','all',w)->>'status'='locked';
 ASSERT (SELECT count(*)=3 AND sum(quantity)=16 FROM public.farm_v2_consumable_balances WHERE user_id=u::text);
 ASSERT (SELECT count(*)=3 AND sum(quantity)=16 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND source_type='farm_v2_task_reward');
 ASSERT (SELECT warehouse_state#>>'{workshop,materials,九霄玉髓}'='1' FROM public.farm_v2_player_state WHERE user_id=u::text);
 ASSERT (SELECT count(*)=4 AND sum(amount)=15 FROM public.core_wallet_ledger WHERE owner_id=u);
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response)
 VALUES (friend::text,'independent-assist','FRIEND:ASSIST:'||u||':2','COMPLETED','{"successful":true}');
 ASSERT farm_v2_rewards.recurring_tasks(friend::text)#>>'{daily,1,progress}'='0';

END
$test$;
ROLLBACK;
