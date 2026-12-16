\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'farm_merit_atomic_pg16'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
\ir ../../artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0019_create_core_wallet_runtime.sql
\i :bank_slice
\ir ../../lib/db/migrations/0017_farm_v2_merit.sql
BEGIN;
\if :{?candidate}
\ir merit-atomic.review.sql
\endif
INSERT INTO auth.users VALUES ('9dee1880-b830-407e-8f88-d9841766a20a'),('a22788fa-204f-4a49-8a49-b5f2069e2d6d');
SELECT farm_v2_bank.post_coin('9dee1880-b830-407e-8f88-d9841766a20a','fixture-merit-fund',30,'credit','farm_crop_exchange','disposable');
SELECT farm_v2_bank.post_coin('a22788fa-204f-4a49-8a49-b5f2069e2d6d','fixture-merit-fund',5,'credit','farm_crop_exchange','disposable');
\if :{?candidate}
\else
-- Existing donation request rejected by the canonical bank for its reason.
SELECT farm_v2_bank.post_coin('9dee1880-b830-407e-8f88-d9841766a20a','fixture-merit-baseline',10,'debit','merit_donation','disposable');
\endif
CREATE FUNCTION pg_temp.merit_fixture_abort_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_id = 'f848ba80-46f9-44d9-b638-6992bf94677c' THEN
    RAISE EXCEPTION 'FIXTURE_MERIT_INSERT_FAILED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER merit_fixture_abort BEFORE INSERT ON public.farm_v2_merit_donations
FOR EACH ROW EXECUTE FUNCTION pg_temp.merit_fixture_abort_insert();
DO $$
DECLARE
  actor uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  other uuid := 'a22788fa-204f-4a49-8a49-b5f2069e2d6d';
  key uuid := '1c437783-26f6-42fb-90c4-a7059eacff1a';
  rejected uuid := 'f848ba80-46f9-44d9-b638-6992bf94677c';
  receipt jsonb;
BEGIN
  BEGIN
    PERFORM pg_temp.farm_merit_atomic_proof(actor,rejected,8);
    RAISE EXCEPTION 'EXPECTED_LATE_FAILURE';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FIXTURE_MERIT_INSERT_FAILED' THEN RAISE; END IF;
  END;
  IF (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=actor) <> 30
     OR EXISTS (SELECT 1 FROM farm_v2_bank.ledger WHERE user_id=actor AND request_key='merit:'||rejected::text)
     OR EXISTS (SELECT 1 FROM public.farm_v2_merit_donations WHERE user_id=actor AND request_id=rejected)
  THEN RAISE EXCEPTION 'LATE_FAILURE_LEFT_ASSET_CHANGE'; END IF;

  receipt := pg_temp.farm_merit_atomic_proof(actor,key,10);
  IF (receipt->>'coins')::int <> 10 OR (receipt->>'merit')::int <> 10
     OR receipt IS DISTINCT FROM pg_temp.farm_merit_atomic_proof(actor,key,10)
  THEN RAISE EXCEPTION 'MERIT_REPLAY_DRIFT'; END IF;
  BEGIN
    PERFORM pg_temp.farm_merit_atomic_proof(actor,key,11);
    RAISE EXCEPTION 'EXPECTED_MERIT_INTENT_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'MERIT_REQUEST_MISMATCH' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM pg_temp.farm_merit_atomic_proof(other,key,10);
    RAISE EXCEPTION 'EXPECTED_INSUFFICIENT_BALANCE';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'MERIT_WALLET_INSUFFICIENT' THEN RAISE; END IF;
  END;
  IF (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=actor) <> 20
     OR (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=other) <> 5
     OR (SELECT count(*) FROM farm_v2_bank.ledger WHERE request_key='merit:'||key::text) <> 1
     OR (SELECT count(*) FROM public.farm_v2_merit_donations WHERE request_id=key) <> 1
  THEN RAISE EXCEPTION 'MERIT_LEDGER_DRIFT'; END IF;
END $$;
ROLLBACK;
\echo MERIT_NATIVE_WALLET_LEDGER_ATOMIC_PROOF_PASS