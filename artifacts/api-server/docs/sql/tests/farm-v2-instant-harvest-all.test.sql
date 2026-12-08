\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE u uuid:=gen_random_uuid(); v_now timestamptz; rejected boolean:=false; bonus integer;
BEGIN
 INSERT INTO auth.users(id) VALUES(u);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active');
 PERFORM public.core_wallet_get_or_create(u);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(u::text,'{}','{}','{}','{}','{}');
 v_now:=date_trunc('milliseconds',clock_timestamp());
 INSERT INTO public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at,matures_at) VALUES
   (u::text,1,true,'GROWING',12,v_now-interval '1 hour',v_now+interval '4 hours'),
   (u::text,2,true,'GROWING',10,v_now-interval '1 hour',v_now+interval '4 hours 1 millisecond'),
   (u::text,3,true,'MATURE',8,v_now-interval '4 hours',v_now-interval '1 millisecond');
 INSERT INTO public.farm_v2_double_harvest_arm(user_id,land_id,planted_at,original_quantity)
 SELECT u::text,land_id,planted_at,planted_quantity FROM public.farm_v2_land WHERE user_id=u::text;
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(u::text,'instant_harvest',2);
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.consume_instant_harvest_all(text,text)','EXECUTE');
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.finish_instant_harvest_double(text,text,integer,timestamptz)','EXECUTE');
 BEGIN
  PERFORM farm_v2_rewards.consume_instant_harvest_all(u::text,'no-verified-action');
 EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM='FARM_TALISMAN_MUTATION_REQUIRED'; END;
 ASSERT rejected;
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES
   (u::text,'instant-a','TALISMAN:instant_harvest:all'),(u::text,'instant-b','TALISMAN:instant_harvest:all');
 BEGIN
  PERFORM farm_v2_rewards.consume_instant_harvest_all(u::text,'instant-a');
  ASSERT farm_v2_rewards.finish_instant_harvest_double(u::text,'instant-a',1,v_now)=12;
  RAISE EXCEPTION 'test_rollback';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='test_rollback'; END;
 ASSERT (SELECT quantity=2 FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='instant_harvest');
 ASSERT (SELECT count(*)=3 FROM public.farm_v2_double_harvest_arm WHERE user_id=u::text);
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u::text);
 PERFORM farm_v2_rewards.consume_instant_harvest_all(u::text,'instant-a');
 ASSERT farm_v2_rewards.finish_instant_harvest_double(u::text,'instant-a',2,v_now)=0;
 ASSERT farm_v2_rewards.finish_instant_harvest_double(u::text,'instant-a',3,v_now)=0;
 bonus:=farm_v2_rewards.finish_instant_harvest_double(u::text,'instant-a',1,v_now);
 ASSERT bonus=12;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',
  response='{"successful":true,"creditedQuantity":24,"harvestedLandIds":[1],"acceleratedLandIds":[2]}'
  WHERE user_id=u::text AND request_id='instant-a';
 -- Acceleration-only is a charm use but not a harvest; the arm must remain.
 PERFORM farm_v2_rewards.consume_instant_harvest_all(u::text,'instant-b');
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',
  response='{"successful":true,"creditedQuantity":0,"harvestedLandIds":[],"acceleratedLandIds":[2]}'
  WHERE user_id=u::text AND request_id='instant-b';
 UPDATE public.farm_v2_mutation SET updated_at=clock_timestamp() WHERE user_id=u::text AND request_id='instant-a';
 ASSERT (SELECT count(*)=2 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND source_type='talisman_use' AND quantity=-1);
 ASSERT (SELECT count(*)=2 FROM public.farm_v2_task_event WHERE user_id=u::text AND source='talisman' AND event_type='talisman');
 ASSERT (SELECT count(*)=1 FROM public.farm_v2_task_event WHERE user_id=u::text AND source='talisman_harvest' AND event_type='harvest');
 ASSERT (SELECT count(*)=2 FROM public.farm_v2_double_harvest_arm WHERE user_id=u::text);
END $test$;
ROLLBACK;
