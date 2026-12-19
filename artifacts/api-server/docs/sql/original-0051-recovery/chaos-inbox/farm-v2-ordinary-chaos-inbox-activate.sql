BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Run only after the new Farm API/UI and same-database Inbox claim path are verified.
-- Activation itself neither sends mail nor edits any player state.
UPDATE farm_v2_rewards.ordinary_chaos_inbox_config
 SET activated_at=coalesce(activated_at,clock_timestamp()),enqueue_enabled=true WHERE singleton;
COMMIT;
