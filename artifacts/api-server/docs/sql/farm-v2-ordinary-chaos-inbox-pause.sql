BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Stop new mails, but preserve eligibility, cursor, outstanding attachments and
-- access to earned rewards. Do not restore the direct payout path after cutover.
UPDATE farm_v2_rewards.ordinary_chaos_inbox_config SET enqueue_enabled=false WHERE singleton;
COMMIT;
