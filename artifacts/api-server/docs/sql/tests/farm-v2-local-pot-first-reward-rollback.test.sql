BEGIN;

DO $test$
DECLARE
  fixture_user uuid;
  baseline integer;
  first_result jsonb;
  replay_result jsonb;
BEGIN
  SELECT user_id, balance INTO STRICT fixture_user, baseline
  FROM farm_v2_bank.wallets ORDER BY user_id LIMIT 1;

  first_result := farm_v2_bank.post_coin(
    fixture_user, 'isolated-pot-credit-regression', 12,
    'credit', 'farm_pot_synthesis', '1:0:1'
  );
  replay_result := farm_v2_bank.post_coin(
    fixture_user, 'isolated-pot-credit-regression', 12,
    'credit', 'farm_pot_synthesis', '1:0:1'
  );
  IF (first_result->>'coins')::integer IS DISTINCT FROM baseline + 12
    OR (first_result->>'duplicate')::boolean IS DISTINCT FROM false
    OR (replay_result->>'coins')::integer IS DISTINCT FROM baseline + 12
    OR (replay_result->>'duplicate')::boolean IS DISTINCT FROM true
    OR replay_result->>'id' IS DISTINCT FROM first_result->>'id'
  THEN
    RAISE EXCEPTION 'POT_FIRST_REWARD_NOT_IDEMPOTENT';
  END IF;

  BEGIN
    PERFORM farm_v2_bank.post_coin(
      fixture_user, 'isolated-unrelated-credit-regression', 12,
      'credit', 'farm_seed_purchase', '1'
    );
    RAISE EXCEPTION 'UNRELATED_CREDIT_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_FARM_WALLET_OPERATION' THEN RAISE; END IF;
  END;
END $test$;

ROLLBACK;
