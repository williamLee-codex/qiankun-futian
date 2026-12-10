BEGIN;
SET LOCAL lock_timeout='5s';
-- Stop issuing new mail, retain accrued cycles and honor already sent mail.
-- Never restore the superseded direct-credit behavior.
LOCK TABLE public.farm_v2_player_state IN SHARE ROW EXCLUSIVE MODE;
UPDATE farm_v2_rewards.chaos_crystal_inbox_config SET enqueue_enabled=false WHERE singleton;
COMMIT;
