\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE u uuid:=gen_random_uuid(); ids integer[]; failed boolean:=false;
BEGIN
 INSERT INTO auth.users(id) VALUES(u);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active');
 PERFORM public.core_wallet_get_or_create(u);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(u::text,'{}','{}','{}','{}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at) VALUES
   (u::text,1,true,'GROWING',12,now()),(u::text,2,true,'MATURE',10,now()),(u::text,3,false,'GROWING',8,now()),
   (u::text,4,true,'MATURE',4,now()),(u::text,5,true,'GROWING',3,now()),(u::text,6,true,'MATURE',2,now());
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(u::text,'double_harvest',3);
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES
   (u::text,'existing-2','TALISMAN:double_harvest:2'),(u::text,'all-main','TALISMAN:double_harvest:all'),
   (u::text,'all-again','TALISMAN:double_harvest:all');
 PERFORM farm_v2_rewards.arm_double_harvest(u::text,'existing-2',2);
 UPDATE public.farm_v2_mutation SET response='{"successful":true}',transaction_state='COMPLETED'
   WHERE user_id=u::text AND request_id='existing-2';
 BEGIN
   ids:=farm_v2_rewards.arm_double_harvest_all(u::text,'all-main');
   ASSERT ids=ARRAY[1,4,5];
   RAISE EXCEPTION 'test rollback';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='test rollback'; END;
 ASSERT (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='double_harvest')=2;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[2]'::jsonb;
 ids:=farm_v2_rewards.arm_double_harvest_all(u::text,'all-main');
 ASSERT ids=ARRAY[1,4,5];
 UPDATE public.farm_v2_mutation SET response='{"successful":true}',transaction_state='COMPLETED'
   WHERE user_id=u::text AND request_id='all-main';
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[1,2,4,5]'::jsonb;
 ASSERT farm_v2_rewards.recurring_tasks(u::text)#>>'{weekly,3,progress}'='2'; -- one event per charm, not plot
 BEGIN
   PERFORM farm_v2_rewards.arm_double_harvest_all(u::text,'all-main');
 EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='FARM_TALISMAN_MUTATION_REQUIRED'; END;
 ASSERT failed;
 failed:=false;
 BEGIN
   PERFORM farm_v2_rewards.arm_double_harvest_all(u::text,'all-again');
 EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='FARM_TALISMAN_NO_ELIGIBLE_LANDS'; END;
 ASSERT failed;
 ASSERT (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='double_harvest')=1;
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.arm_double_harvest_all(text,text)','EXECUTE');
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.arm_double_harvest_all(text,text)','EXECUTE');
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,'harvest-1','HARVEST:1'),(u::text,'harvest-4','HARVEST:4'),(u::text,'harvest-5','HARVEST:5'),(u::text,'harvest-6','HARVEST:6'),(u::text,'harvest-2','HARVEST:2');
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-1',u::text,1)=12;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-1',u::text,1)=0;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-6',u::text,6)=0;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[2,4,5]'::jsonb;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-4',u::text,4)=4;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-5',u::text,5)=3;
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'harvest-2',u::text,2)=10;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[]'::jsonb;

 -- A sixth-field effect created by the old implementation keeps its entitlement.
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,'old-six','TALISMAN:double_harvest:6'),(u::text,'no-stock','TALISMAN:double_harvest:all'),(u::text,'old-six-harvest','HARVEST:6');
 PERFORM farm_v2_rewards.arm_double_harvest(u::text,'old-six',6);
 UPDATE public.farm_v2_mutation SET response='{"successful":true}',transaction_state='COMPLETED'
   WHERE user_id=u::text AND request_id='old-six';
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[6]'::jsonb;
 failed:=false;
 BEGIN
   PERFORM farm_v2_rewards.arm_double_harvest_all(u::text,'no-stock');
 EXCEPTION WHEN raise_exception THEN failed:=SQLERRM='FARM_TALISMAN_NO_STOCK'; END;
 ASSERT failed;
 ASSERT (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='double_harvest')=0;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[6]'::jsonb;
 ASSERT NOT EXISTS(SELECT 1 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND source_key='no-stock');
 ASSERT farm_v2_rewards.finish_double_harvest(u::text,'old-six-harvest',u::text,6)=2;
 ASSERT farm_v2_rewards.read_active_talismans(u::text)->'doubleLandIds'='[]'::jsonb;
END $test$;
ROLLBACK;
