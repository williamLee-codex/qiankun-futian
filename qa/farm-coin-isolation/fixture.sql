-- Stand-in central wallet with the production signature and idempotency semantics.
-- The real core is never modified; this only lets the farm side be proven in isolation.
DO $r$ DECLARE r text; BEGIN
 FOR r IN SELECT unnest(ARRAY['farm_v2_runtime','anon','authenticated']) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN',r); END IF;
 END LOOP; END $r$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.core_wallets(owner_id uuid PRIMARY KEY, coin_balance bigint NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'active');
CREATE TABLE IF NOT EXISTS public.core_wallet_ledger(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL, currency text NOT NULL,
 direction text NOT NULL, amount integer NOT NULL, idempotency_key text NOT NULL UNIQUE,
 reason text, reference text, app text, reversal_of uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION public.core_wallet_get_or_create(p uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.core_wallets(owner_id) VALUES(p) ON CONFLICT DO NOTHING; $$;
CREATE OR REPLACE FUNCTION public.farm_v2_identity_active(p uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true; $$;
CREATE OR REPLACE FUNCTION public.core_wallet_apply_transaction(p_owner uuid,p_amount integer,p_currency text,p_direction text,
 p_key text,p_reason text,p_ref text,p_app text,p_original uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l public.core_wallet_ledger%ROWTYPE; b bigint;
BEGIN
 SELECT * INTO l FROM public.core_wallet_ledger WHERE idempotency_key=p_key;
 IF FOUND THEN RETURN jsonb_build_object('result_status','duplicate','transaction',to_jsonb(l)); END IF;
 SELECT coin_balance INTO b FROM public.core_wallets WHERE owner_id=p_owner FOR UPDATE;
 IF p_direction='debit' AND b<p_amount THEN RETURN jsonb_build_object('result_status','insufficient'); END IF;
 INSERT INTO public.core_wallet_ledger(owner_id,currency,direction,amount,idempotency_key,reason,reference,app)
 VALUES(p_owner,p_currency,p_direction,p_amount,p_key,p_reason,p_ref,p_app) RETURNING * INTO l;
 UPDATE public.core_wallets SET coin_balance=coin_balance+CASE WHEN p_direction='credit' THEN p_amount ELSE -p_amount END WHERE owner_id=p_owner;
 RETURN jsonb_build_object('result_status','created','transaction',to_jsonb(l));
END $$;

CREATE OR REPLACE FUNCTION public.farm_v2_coin_land_entitlements(p_user uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb; $$;
-- Stubs only: the real objects come from the production migrations.
CREATE TABLE IF NOT EXISTS public.farm_v2_signin_days(
 user_id text NOT NULL, cycle_number integer NOT NULL, cycle_day integer NOT NULL,
 is_makeup boolean NOT NULL DEFAULT false, reward_transaction_id uuid NOT NULL DEFAULT gen_random_uuid(),
 PRIMARY KEY(user_id,cycle_number,cycle_day));
CREATE OR REPLACE FUNCTION public.farm_v2_activity_credit_coins(p_owner uuid,p_user text,p_day date)
 RETURNS void LANGUAGE sql AS $$ SELECT NULL::void; $$;
CREATE TABLE IF NOT EXISTS public.farm_v2_signin_cycles(
 user_id text NOT NULL, cycle_number integer NOT NULL, cycle_start_day date NOT NULL,
 reward_snapshot jsonb, perfect_reward_claimed_at timestamptz,
 PRIMARY KEY(user_id,cycle_number));
CREATE TABLE IF NOT EXISTS public.farm_v2_signin_makeup_grants(
 user_id text NOT NULL, cycle_number integer NOT NULL, grant_day date NOT NULL);
CREATE TABLE IF NOT EXISTS public.farm_v2_signin_perfect_badges(
 user_id text NOT NULL, cycle_number integer NOT NULL, PRIMARY KEY(user_id,cycle_number));
CREATE OR REPLACE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p text) RETURNS uuid
 LANGUAGE sql AS $$ SELECT p::uuid; $$;
CREATE OR REPLACE FUNCTION public.farm_v2_apply_wallet_transaction(p_owner_id uuid,p_amount integer,p_currency text,
 p_direction text,p_key text,p_reason text,p_reference_id text,p_reference_type text,p_original uuid)
RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('result_status','created','transaction',jsonb_build_object('id',gen_random_uuid())); $$;
CREATE SCHEMA IF NOT EXISTS farm_v2_rewards;
CREATE TABLE IF NOT EXISTS public.farm_v2_player_state(user_id text PRIMARY KEY, coins integer NOT NULL DEFAULT 0);
