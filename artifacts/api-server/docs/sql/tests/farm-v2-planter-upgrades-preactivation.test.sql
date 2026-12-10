\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE u text:='00000000-0000-4000-8000-000000000001'; result jsonb;
BEGIN
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.read_planter_upgrades(text)','EXECUTE');
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.upgrade_mystic_pot(text,text,text)','EXECUTE');
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u,'{}','{"workshop":{"pots":[{"id":"legacy-preactivation","grade":"黃","species":3,"displayed":true}]}}','{}','{}','{}');
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(u,'mystic_upgrade',1);
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action)
 VALUES (u,'preactivation','WORKSHOP:mystic_upgrade:legacy-preactivation');
 result:=farm_v2_rewards.upgrade_mystic_pot(u,'preactivation','legacy-preactivation');
 ASSERT result='{"successful":true,"potId":"legacy-preactivation","species":3}';
 ASSERT (SELECT warehouse_state#>>'{workshop,pots,0,grade}'='玄' FROM public.farm_v2_player_state WHERE user_id=u);
END $test$;
ROLLBACK;
