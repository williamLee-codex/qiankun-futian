-- Remove the release callable without reverting legitimate player upgrades
-- or deleting their debit/audit receipts.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION IF EXISTS farm_v2_rewards.upgrade_mystic_pot(text,text,text);
COMMIT;
