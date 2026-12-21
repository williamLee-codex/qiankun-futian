BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- First-time cutover retains the agreed no-backdating rule; resume leaves the
-- original timer baseline, complete cycles and all attachment history intact.
LOCK TABLE public.farm_v2_player_state IN SHARE ROW EXCLUSIVE MODE;
UPDATE farm_v2_rewards.chaos_crystal_config
 SET activated_at=date_trunc('milliseconds',clock_timestamp())
 WHERE singleton AND activated_at IS NULL;
UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=true WHERE singleton;
COMMIT;
