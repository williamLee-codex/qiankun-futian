-- Forward pair: 0017 then hardened 0022 under one management API migration.
-- Preserve all historical journal entries. Target only the verified Farm production database.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
SELECT pg_advisory_xact_lock(hashtextextended('imperial-compass-production-migrations',0));
DO $farm_merit_forward$
BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::int/10000<>17
  OR (SELECT max(version) FROM supabase_migrations.schema_migrations) IS DISTINCT FROM '20261216000153'
  OR to_regclass('public.farm_v2_player_state') IS NULL OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
  OR to_regclass('farm_v2_bank.wallets') IS NULL OR to_regclass('farm_v2_bank.ledger') IS NULL
  OR to_regclass('public.farm_v2_merit_donations') IS NOT NULL OR to_regclass('public.farm_v2_merit_mountains') IS NOT NULL
  OR to_regprocedure('public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz)') IS NOT NULL
  OR EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE name IN ('farm_v2_merit','farm_v2_merit_wallet_debit','farm_v2_merit_forward_0017_0022'))
  OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT(rolsuper OR rolbypassrls OR rolcreaterole))
  OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)')
    AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres')
 THEN RAISE EXCEPTION 'FARM_MERIT_FORWARD_BASELINE_CHANGED'; END IF;
 IF (SELECT count(*) FROM (VALUES
  ('20261017002001','farm_v2_authority_reconciliation','691ae6ed4078f4795ce7937b0d4cdbe0f545951fb6522de67befb326410e9da6'),
  ('20261017002002','farm_v2_game_baseline','631dd9e4561bbd9cfe592f51be1996e544c7b1a45fe35e88e02656a3fa036c2f'),
  ('20261017002003','farm_v2_recovery_observation','280dd47e58c49fddc5476db0ae2bf82484fae16e09af70a644903a05bad41a21'),
  ('20261112000132','farm_v2_local_coin_bank','645306558c2dfd7f58665ec23dd96ba0145c7233ef30de02242c007d73949052')
 ) e(version,name,digest) JOIN supabase_migrations.schema_migrations m USING(version,name)
 WHERE array_length(m.statements,1)=1 AND encode(sha256(convert_to(m.statements[1],'UTF8')),'hex')=e.digest)<>4
 THEN RAISE EXCEPTION 'FARM_MERIT_HISTORICAL_SIGNATURE_CHANGED'; END IF;
END $farm_merit_forward$;

-- 功德殿 ledger: donations, planted merit mountains and the wallet bridge.
-- The wallet is read from the bank line's own table, never from a client value;
-- until the bank line exposes it the function raises MERIT_WALLET_UNAVAILABLE.


CREATE TABLE IF NOT EXISTS public.farm_v2_merit_donations (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  coins integer NOT NULL CHECK (coins > 0),
  merit integer NOT NULL CHECK (merit > 0),
  month date NOT NULL,
  carry smallint NOT NULL DEFAULT 0 CHECK (carry >= 0 AND carry < 100),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS farm_v2_merit_donations_user_time
  ON public.farm_v2_merit_donations (user_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.farm_v2_merit_mountains (
  user_id uuid NOT NULL,
  species smallint NOT NULL CHECK (species BETWEEN 1 AND 6),
  planted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, species)
);

ALTER TABLE public.farm_v2_merit_donations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_merit_mountains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_merit_donations, public.farm_v2_merit_mountains FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_wallet(p_user uuid)
RETURNS integer LANGUAGE plpgsql STABLE STRICT SET search_path = '' AS $$
DECLARE v_balance integer;
BEGIN
  IF to_regclass('farm_v2_bank.wallet_balances') IS NULL THEN
    RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE';
  END IF;
  EXECUTE 'SELECT coalesce(sum(balance),0)::integer FROM farm_v2_bank.wallet_balances
            WHERE user_id = $1 AND currency = ''coin''' INTO v_balance USING p_user;
  IF v_balance IS NULL OR v_balance < 0 THEN RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE'; END IF;
  RETURN v_balance;
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_donations(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'requestId', request_id, 'coins', coins, 'merit', merit, 'month', to_char(month,'YYYY-MM-DD'),
    'carry', carry, 'occurredAt', (extract(epoch FROM occurred_at) * 1000)::bigint
  ) ORDER BY occurred_at), '[]'::jsonb)
  FROM public.farm_v2_merit_donations WHERE user_id = p_user;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_mountains(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'species', species, 'plantedAt', (extract(epoch FROM planted_at) * 1000)::bigint
  ) ORDER BY species), '[]'::jsonb)
  FROM public.farm_v2_merit_mountains WHERE user_id = p_user;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_record_donation(
  p_user uuid, p_request uuid, p_coins integer, p_merit integer, p_month text, p_carry integer, p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_coins IS NULL OR p_coins < 1 OR p_merit IS NULL OR p_merit < 1
  THEN RAISE EXCEPTION 'MERIT_AMOUNT_INVALID'; END IF;
  SELECT receipt INTO v_receipt FROM public.farm_v2_merit_donations
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN RETURN v_receipt; END IF;
  v_receipt := jsonb_build_object('status','committed','coins',p_coins,'merit',p_merit,
    'month',p_month,'carry',p_carry,'requestId',p_request,'occurredAt',to_jsonb(p_at));
  INSERT INTO public.farm_v2_merit_donations (user_id,request_id,coins,merit,month,carry,occurred_at,receipt)
  VALUES (p_user,p_request,p_coins,p_merit,p_month::date,p_carry,p_at,v_receipt);
  RETURN v_receipt;
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_record_mountain(p_user uuid, p_species integer, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_user IS NULL OR p_species IS NULL OR p_species < 1 OR p_species > 6 THEN
    RAISE EXCEPTION 'MERIT_SPECIES_INVALID';
  END IF;
  INSERT INTO public.farm_v2_merit_mountains (user_id,species,planted_at)
  VALUES (p_user,p_species,p_at) ON CONFLICT (user_id,species) DO NOTHING;
  RETURN jsonb_build_object('status','committed','species',p_species,'plantedAt',to_jsonb(p_at));
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT SELECT, INSERT ON public.farm_v2_merit_donations TO farm_v2_runtime;
    GRANT SELECT, INSERT ON public.farm_v2_merit_mountains TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_wallet(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_donations(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_mountains(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_record_donation(uuid,uuid,integer,integer,text,integer,timestamptz) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_record_mountain(uuid,integer,timestamptz) TO farm_v2_runtime;
  END IF;
END $$;
-- 功德殿 donation: the bank debit and the merit entry commit together or not
-- at all. The debit stays on the bank line's own post_coin, so the balance
-- guard, the intent check, the immutable ledger and the replay key all keep
-- their single implementation; this migration only adds the reason that path
-- is missing and the transaction that pairs it with the merit row.


-- Refuse to replace a different live bank implementation.
DO $bank_shape$
BEGIN
  IF (SELECT encode(sha256(convert_to(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')),'UTF8')),'hex')
        FROM pg_proc WHERE oid=to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)'))
    IS DISTINCT FROM '9e0e97b9350052cd06c5eb96aa44b5ed9d71b787b0571bd6a5fd96e71d930e98' THEN RAISE EXCEPTION 'MERIT_BANK_BASELINE_MISMATCH'; END IF;
END $bank_shape$;

-- Same as the released bank, including pot synthesis credits, plus the merit debit reason.
-- CREATE OR REPLACE keeps the existing EXECUTE grant to farm_v2_runtime.
CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin(p_user uuid,p_request text,p_amount integer,p_direction text,p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_amount IS NULL OR p_amount<=0
 OR p_direction IS NULL OR p_direction NOT IN ('credit','debit') OR p_reference IS NULL OR p_reason IS NULL
 OR NOT ((p_direction='debit' AND p_reason IN ('farm_seed_purchase','farm_pot_synthesis','farm_decor_purchase','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_v2_land_unlock','farm_merit_donation'))
 OR (p_direction='credit' AND p_reason IN ('farm_crop_exchange','farm_mission_reward','farm_pot_synthesis'))) THEN
 RAISE EXCEPTION 'INVALID_FARM_WALLET_OPERATION'; END IF;
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 SELECT * INTO w FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='op:'||p_request;
 IF FOUND THEN
  IF (e.amount,e.direction,e.reason,e.reference) IS DISTINCT FROM (p_amount,p_direction,p_reason,p_reference) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('id',e.id,'duplicate',true,'coins',w.balance);
 END IF;
 IF p_direction='debit' AND w.balance<p_amount THEN RAISE EXCEPTION 'FARM_COIN_INSUFFICIENT'; END IF;
 UPDATE farm_v2_bank.wallets SET balance=balance+CASE WHEN p_direction='credit' THEN p_amount ELSE -p_amount END,updated_at=now() WHERE user_id=p_user RETURNING * INTO w;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference) VALUES(p_user,'op:'||p_request,p_amount,p_direction,p_reason,p_reference) RETURNING * INTO e;
 RETURN jsonb_build_object('id',e.id,'duplicate',false,'coins',w.balance);
END; $$;

-- 0017 read a bank table by name. The bank line exposes balances through
-- read_balances, so read that and never a guessed table.
CREATE OR REPLACE FUNCTION public.farm_v2_merit_wallet(p_user uuid)
RETURNS integer LANGUAGE plpgsql STABLE STRICT SET search_path = '' AS $$
DECLARE v_balance integer; v_read jsonb;
BEGIN
  IF to_regprocedure('farm_v2_bank.read_balances(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE';
  END IF;
  EXECUTE 'SELECT farm_v2_bank.read_balances($1)' INTO v_read USING p_user;
  v_balance := (v_read->>'coins')::integer;
  IF v_balance IS NULL OR v_balance < 0 THEN RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE'; END IF;
  RETURN v_balance;
END; $$;

-- Row level security has no policies here, so the restricted runtime role saw
-- an empty history and could not plant. These read the caller's own rows from
-- the trusted server role; they are revoked from every browser role below.
CREATE OR REPLACE FUNCTION public.farm_v2_merit_donations(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'requestId', request_id, 'coins', coins, 'merit', merit, 'month', to_char(month,'YYYY-MM-DD'),
    'carry', carry, 'occurredAt', (extract(epoch FROM occurred_at) * 1000)::bigint
  ) ORDER BY occurred_at), '[]'::jsonb)
  FROM public.farm_v2_merit_donations WHERE user_id = p_user;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_mountains(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'species', species, 'plantedAt', (extract(epoch FROM planted_at) * 1000)::bigint
  ) ORDER BY species), '[]'::jsonb)
  FROM public.farm_v2_merit_mountains WHERE user_id = p_user;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_donate(
  p_user uuid, p_request uuid, p_coins integer, p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_prior public.farm_v2_merit_donations;
  v_debit jsonb;
  v_carry smallint := 0;
  v_month date;
  v_total integer;
  v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_coins IS NULL OR p_coins < 1 OR p_coins > 2147483647 OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RAISE EXCEPTION 'MERIT_AMOUNT_INVALID'; END IF;

  -- Read Committed keeps the replay lookup below inside the actor lock's view.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'MERIT_TRANSACTION_ISOLATION';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_merit:' || p_user::text));

  SELECT * INTO v_prior FROM public.farm_v2_merit_donations
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    IF v_prior.coins <> p_coins THEN RAISE EXCEPTION 'MERIT_REQUEST_CONFLICT'; END IF;
    -- A stored donation is only honoured while its bank debit exists.
    IF NOT EXISTS (SELECT 1 FROM farm_v2_bank.ledger
                    WHERE user_id = p_user AND request_key = 'op:merit:' || p_request::text
                      AND direction = 'debit' AND amount = v_prior.coins
                      AND reason = 'farm_merit_donation' AND reference = 'merit:' || p_request::text) THEN
      RAISE EXCEPTION 'MERIT_LEDGER_INCONSISTENT';
    END IF;
    RETURN v_prior.receipt;
  END IF;

  BEGIN
    v_debit := farm_v2_bank.post_coin(p_user, 'merit:' || p_request::text, p_coins,
      'debit', 'farm_merit_donation', 'merit:' || p_request::text);
  EXCEPTION WHEN raise_exception THEN
    -- Roll the bank subtransaction back and speak the route's vocabulary.
    IF SQLERRM = 'FARM_COIN_INSUFFICIENT' THEN RAISE EXCEPTION 'MERIT_WALLET_INSUFFICIENT'; END IF;
    RAISE;
  END;

  IF v_debit->'duplicate' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'MERIT_LEDGER_INCONSISTENT';
  END IF;
  -- A debit the balance projection cannot see is a drift, not a donation.
  IF (public.farm_v2_merit_wallet(p_user)) <> (v_debit->>'coins')::integer THEN
    RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE';
  END IF;

  SELECT carry INTO v_carry FROM public.farm_v2_merit_donations
   WHERE user_id = p_user ORDER BY occurred_at DESC, request_id DESC LIMIT 1;
  v_carry := coalesce(v_carry, 0);
  v_month := (to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM') || '-01')::date;

  SELECT coalesce(sum(merit), 0)::integer + p_coins INTO v_total
   FROM public.farm_v2_merit_donations WHERE user_id = p_user;

  v_receipt := jsonb_build_object('status','committed','coins',p_coins,'merit',p_coins,
    'month',to_char(v_month,'YYYY-MM-DD'),'carry',v_carry,'requestId',p_request,
    'occurredAt',to_jsonb(p_at),'coinBalance',(v_debit->>'coins')::integer,
    'walletTransactionId',v_debit->>'id','meritTotal',v_total);

  INSERT INTO public.farm_v2_merit_donations
    (user_id, request_id, coins, merit, month, carry, occurred_at, receipt)
  VALUES (p_user, p_request, p_coins, p_coins, v_month, v_carry, p_at, v_receipt);
  RETURN v_receipt;
END; $$;

-- Even a direct bank debit cannot commit without the matching merit receipt.
CREATE FUNCTION farm_v2_bank.require_merit_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM public.farm_v2_merit_donations d
    WHERE d.user_id=NEW.user_id AND NEW.request_key='op:merit:'||d.request_id::text
      AND NEW.reference='merit:'||d.request_id::text AND NEW.direction='debit'
      AND d.coins=NEW.amount AND d.merit=NEW.amount
      AND d.receipt->>'walletTransactionId'=NEW.id::text)
  THEN RAISE EXCEPTION 'MERIT_BANK_DEBIT_REQUIRES_RECEIPT'; END IF;
  RETURN NULL;
END $guard$;
REVOKE ALL ON FUNCTION farm_v2_bank.require_merit_receipt() FROM PUBLIC, anon, authenticated, farm_v2_runtime;
CREATE CONSTRAINT TRIGGER farm_v2_merit_bank_debit_receipt
AFTER INSERT ON farm_v2_bank.ledger DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.reason='farm_merit_donation') EXECUTE FUNCTION farm_v2_bank.require_merit_receipt();

-- Postgres grants EXECUTE to PUBLIC by default, and these now run as the
-- owner, so close the browser roles explicitly before granting the runtime.
REVOKE ALL ON FUNCTION public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_merit_wallet(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_merit_donations(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_merit_mountains(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_merit_record_mountain(uuid,integer,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_merit_record_donation(uuid,uuid,integer,integer,text,integer,timestamptz) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_wallet(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_donations(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_merit_mountains(uuid) TO farm_v2_runtime;
    REVOKE EXECUTE ON FUNCTION public.farm_v2_merit_record_mountain(uuid,integer,timestamptz) FROM farm_v2_runtime;
    REVOKE INSERT, UPDATE, DELETE ON public.farm_v2_merit_donations, public.farm_v2_merit_mountains FROM farm_v2_runtime;
    -- The ledger-only writer can mint merit without a debit; only the
    -- donation transaction above may be reached from the runtime role.
    REVOKE EXECUTE ON FUNCTION public.farm_v2_merit_record_donation(uuid,uuid,integer,integer,text,integer,timestamptz) FROM farm_v2_runtime;
  END IF;
END $$;
DO $farm_merit_post$
BEGIN
 IF NOT has_function_privilege('farm_v2_runtime','public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz)','execute')
  OR has_function_privilege('anon','public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz)','execute')
  OR has_function_privilege('authenticated','public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz)','execute')
  OR has_function_privilege('farm_v2_runtime','public.farm_v2_merit_record_mountain(uuid,integer,timestamptz)','execute')
  OR has_table_privilege('farm_v2_runtime','public.farm_v2_merit_donations','INSERT,UPDATE,DELETE')
  OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_bank.ledger'::regclass AND tgname='farm_v2_merit_bank_debit_receipt' AND tgdeferrable AND tginitdeferred)
  OR EXISTS(SELECT FROM public.farm_v2_merit_donations) OR EXISTS(SELECT FROM public.farm_v2_merit_mountains)
 THEN RAISE EXCEPTION 'FARM_MERIT_FORWARD_POSTCHECK'; END IF;
END $farm_merit_post$;
