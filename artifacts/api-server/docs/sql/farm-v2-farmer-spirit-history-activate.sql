BEGIN;
SET LOCAL lock_timeout='5s';
-- Start a new evidence window on each re-enable. Never bridge a capture gap
-- from the player's current spirit or recalculate old harvests.
UPDATE farm_v2_rewards.farmer_spirit_config
 SET active_from_ms=greatest(coalesce(active_from_ms+1,1),ceil(extract(epoch FROM clock_timestamp())*1000)::bigint),
 capture_enabled=true
 WHERE singleton AND NOT capture_enabled;
COMMIT;
