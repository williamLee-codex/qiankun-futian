-- Run only on the isolated Farm test database; leaves no fixtures.
BEGIN;
DO $test$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); snapshot jsonb;
BEGIN
 INSERT INTO auth.users(id) VALUES(a),(b);
 INSERT INTO core.users(auth_user_id,status) VALUES(a,'active'),(b,'active');
 PERFORM public.core_wallet_get_or_create(a);
 PERFORM public.core_wallet_get_or_create(b);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT x::text,'{}','{"crops":{},"seeds":{}}','{}','{}','{}' FROM unnest(ARRAY[a,b]) x;
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
 VALUES(a::text,'farm_protection_1h',8),(a::text,'double_harvest',5),(a::text,'instant_harvest',3);
 snapshot:=farm_v2_rewards.read_consumables(a::text);
 ASSERT snapshot->>'status'='ready';
 ASSERT snapshot#>>'{items,farm_protection_1h}'='8';
 ASSERT snapshot#>>'{items,double_harvest}'='5';
 ASSERT snapshot#>>'{items,instant_harvest}'='3';
 ASSERT farm_v2_rewards.read_consumables(b::text)#>>'{items,farm_protection_1h}'='0';
 ASSERT farm_v2_rewards.read_consumables(NULL)->>'status'='unverified_identity';
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.read_consumables(text)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.read_consumables(text)','EXECUTE');
 ASSERT NOT has_table_privilege('farm_v2_runtime','public.farm_v2_consumable_ledger','INSERT,UPDATE,DELETE');
END $test$;
ROLLBACK;
