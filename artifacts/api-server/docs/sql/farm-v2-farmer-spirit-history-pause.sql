BEGIN;
SET LOCAL lock_timeout='5s';
-- Keep evidence and settled assets; callers fall back to no historic spirit.
UPDATE farm_v2_rewards.farmer_spirit_config SET capture_enabled=false WHERE singleton;
COMMIT;
