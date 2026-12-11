-- Safe operational rollback: stop upgrades without reversing completed assets,
-- historical receipts or dropping the earth balance whitelist. Keep read access
-- so already-held charms stay visible while consumption is paused.
BEGIN;
REVOKE EXECUTE ON FUNCTION farm_v2_rewards.upgrade_planter_pot(text,text,text,text),
 farm_v2_rewards.upgrade_mystic_pot(text,text,text) FROM farm_v2_runtime;
COMMIT;
