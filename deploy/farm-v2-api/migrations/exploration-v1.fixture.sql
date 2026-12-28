CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE farm_v2_runtime;
CREATE SCHEMA farm_v2_bank;
CREATE TABLE public.farm_v2_player_state(user_id text PRIMARY KEY,warehouse_state jsonb NOT NULL,updated_at timestamptz DEFAULT now());
CREATE TABLE public.farm_v2_mutation(user_id text,transaction_state text,wallet_transaction jsonb);
CREATE TABLE public.farm_v2_consumable_balances(user_id text,item_id text,quantity int,updated_at timestamptz DEFAULT now(),PRIMARY KEY(user_id,item_id));
CREATE TABLE public.farm_v2_consumable_ledger(user_id text,item_id text,quantity int,source_type text,source_key text,UNIQUE(user_id,item_id,source_type,source_key));
CREATE TABLE farm_v2_bank.wallets(user_id uuid PRIMARY KEY,balance int NOT NULL DEFAULT 0,updated_at timestamptz DEFAULT now());
CREATE TABLE farm_v2_bank.ledger(user_id uuid,request_key text,amount int,direction text,reason text,reference text,UNIQUE(user_id,request_key));
CREATE TABLE public.core_fixture(user_id uuid PRIMARY KEY,free int DEFAULT 0,paid int DEFAULT 0);
CREATE TABLE public.core_fixture_ledger(user_id uuid,request_key text,amount int,PRIMARY KEY(user_id,request_key));
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT user_id::uuid FROM public.farm_v2_player_state WHERE user_id=p_user $$;
CREATE FUNCTION public.core_wallet_apply_transaction(p_actor uuid,p_qty int,p_currency text,p_direction text,p_key text,p_reason text,p_ref text,p_type text,p_unused uuid) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN
 IF current_setting('fixture.fail_core',true)='true' THEN RAISE EXCEPTION 'FIXTURE_CORE_FAIL'; END IF;
 INSERT INTO public.core_fixture(user_id) VALUES(p_actor) ON CONFLICT DO NOTHING;
 INSERT INTO public.core_fixture_ledger VALUES(p_actor,p_key,p_qty);
 UPDATE public.core_fixture SET free=free+p_qty WHERE user_id=p_actor;
 RETURN jsonb_build_object('result_status','created','transaction',jsonb_build_object('free_crystal_amount',p_qty,'paid_crystal_amount',0));
 END $$;
INSERT INTO public.farm_v2_player_state VALUES('11111111-1111-4111-8111-111111111111','{"workshop":{"pots":[],"materials":{}}}',now()),('22222222-2222-4222-8222-222222222222','{"workshop":{"pots":[],"materials":{}}}',now());
