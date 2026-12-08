-- Disposable fixture only; begin and roll back every row.
BEGIN;
DO $test$
DECLARE u uuid:=gen_random_uuid(); a jsonb; blocked boolean:=false;
BEGIN
 INSERT INTO auth.users(id) VALUES(u);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active');
 PERFORM public.core_wallet_get_or_create(u);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(u::text,'{}','{}','{}','{}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at) VALUES
 (u::text,1,true,'GROWING',12,now()),(u::text,2,true,'MATURE',10,now());
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(u::text,'double_harvest',2);
 ASSERT NOT has_table_privilege('farm_v2_runtime','public.farm_v2_double_harvest_arm','INSERT,UPDATE,DELETE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.arm_double_harvest(text,text,integer)','EXECUTE');
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES (u::text,'arm-1','TALISMAN:double_harvest:1'),(u::text,'arm-2','TALISMAN:double_harvest:2'),(u::text,'retry-1','TALISMAN:double_harvest:1');
 PERFORM farm_v2_rewards.arm_double_harvest(u::text,'arm-1',1);
 BEGIN
   PERFORM farm_v2_rewards.arm_double_harvest(u::text,'retry-1',1);
 EXCEPTION WHEN raise_exception THEN blocked:=SQLERRM='FARM_TALISMAN_LAND_ALREADY_ARMED'; END;
 ASSERT blocked;
 PERFORM farm_v2_rewards.arm_double_harvest(u::text,'arm-2',2);
 UPDATE public.farm_v2_mutation SET response='{"successful":true}',transaction_state='COMPLETED' WHERE user_id=u::text AND request_id IN ('arm-1','arm-2');
 a:=farm_v2_rewards.read_active_talismans(u::text);
 ASSERT a->'doubleLandIds'='[1,2]'::jsonb;
 ASSERT a->'protectionExpiresAt'='null'::jsonb;
 ASSERT farm_v2_rewards.recurring_tasks(u::text)#>>'{weekly,3,progress}'='2';
 ASSERT farm_v2_rewards.recurring_tasks(u::text)#>>'{daily,1,progress}'='0';
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,'harvest-1','HARVEST:1'),(u::text,'harvest-2','QUICK:harvest:start');
 BEGIN
  ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-1',u::text,1)=12;
  RAISE EXCEPTION 'force rollback';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='force rollback'; END;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[1,2]'::jsonb;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-1',u::text,1)=12;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-1',u::text,1)=0;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[2]'::jsonb;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-2',u::text,2)=10;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[]'::jsonb;
END $test$;
ROLLBACK;
