BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
LOCK TABLE public.farm_v2_player_state IN SHARE ROW EXCLUSIVE MODE;
UPDATE farm_v2_rewards.farmer_growth_config SET is_active=false WHERE singleton AND is_active;
COMMIT;
