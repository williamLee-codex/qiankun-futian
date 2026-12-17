-- 功德殿 ledger: donations, planted merit mountains and the wallet bridge.
-- The wallet is read from the bank line's own table, never from a client value;
-- until the bank line exposes it the function raises MERIT_WALLET_UNAVAILABLE.
BEGIN;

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

COMMIT;
