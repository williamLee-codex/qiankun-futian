BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Apply only once the API/UI release is live. Briefly serialize cutover
-- with Farm player writes so no transition straddles the cutover snapshot.
LOCK TABLE public.farm_v2_player_state IN SHARE ROW EXCLUSIVE MODE;
UPDATE farm_v2_rewards.chaos_crystal_config
SET activated_at=date_trunc('milliseconds',clock_timestamp())
WHERE singleton AND activated_at IS NULL
RETURNING activated_at;
COMMIT;
