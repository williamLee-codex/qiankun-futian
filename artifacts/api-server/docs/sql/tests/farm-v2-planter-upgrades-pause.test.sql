\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('00000000-0000-4000-8000-000000000001','{}','{}','{}','{}','{}');
INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
VALUES ('00000000-0000-4000-8000-000000000001','earth_upgrade',2);
GRANT USAGE ON SCHEMA farm_v2_rewards TO farm_v2_runtime;
SET LOCAL ROLE farm_v2_runtime;
DO $test$
BEGIN
 ASSERT NOT has_function_privilege(current_user,'farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege(current_user,'farm_v2_rewards.upgrade_mystic_pot(text,text,text)','EXECUTE');
 ASSERT has_function_privilege(current_user,'farm_v2_rewards.read_planter_upgrades(text)','EXECUTE'), 'Pause must not hide owned upgrade charms';
 ASSERT NOT has_function_privilege('anon','farm_v2_rewards.read_planter_upgrades(text)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.read_planter_upgrades(text)','EXECUTE');
 ASSERT (farm_v2_rewards.read_planter_upgrades('00000000-0000-4000-8000-000000000001')->>'earth_upgrade')::int=2;
 ASSERT farm_v2_rewards.read_planter_upgrades('unverified')->>'status'='unverified_identity';
END $test$;
ROLLBACK;
