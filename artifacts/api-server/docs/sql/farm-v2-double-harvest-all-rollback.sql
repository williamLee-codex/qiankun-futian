-- Roll API and UI back before applying this rollback. Already awarded
-- effects and ledger rows must survive, and the original harvest RPC still redeems those effects.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DROP FUNCTION farm_v2_rewards.arm_double_harvest_all(text,text);
COMMIT;
