-- Roll back the API to its parent before removing these additive capabilities.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION IF EXISTS farm_v2_rewards.finish_instant_harvest_double(text,text,integer,timestamptz);
DROP FUNCTION IF EXISTS farm_v2_rewards.consume_instant_harvest_all(text,text);
COMMIT;
