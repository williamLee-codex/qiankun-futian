BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
LOCK TABLE public.farm_v2_player_state IN SHARE ROW EXCLUSIVE MODE;
UPDATE farm_v2_rewards.farmer_growth_config
SET is_active=true,active_from_ms=greatest(active_from_ms+1,ceil(extract(epoch FROM clock_timestamp())*1000)::bigint)
WHERE singleton AND NOT is_active RETURNING active_from_ms;
COMMIT;
