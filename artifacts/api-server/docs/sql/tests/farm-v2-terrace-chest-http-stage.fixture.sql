DO $$BEGIN IF current_database()<>'postgres' OR inet_server_addr()<>'127.0.0.1'::inet OR NOT terrace_spirit_qa.isolated()
THEN RAISE EXCEPTION 'LOCAL_CHEST_FIXTURE_ONLY'; END IF; END$$;
CREATE ROLE farm_v2_runtime NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE SCHEMA core;
CREATE TABLE IF NOT EXISTS core.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT users_status_check CHECK (status IN ('active', 'archived', 'deleted'))
);
CREATE TABLE IF NOT EXISTS public.core_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  coin_balance integer NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),
  crystal_balance integer NOT NULL DEFAULT 0 CHECK (crystal_balance >= 0),
  destiny_ticket_balance integer NOT NULL DEFAULT 0 CHECK (destiny_ticket_balance >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.farm_v2_identity_active(p_user_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
 SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND deleted_at IS NULL
  AND (banned_until IS NULL OR banned_until<=now()))
 AND NOT EXISTS(SELECT 1 FROM core.users WHERE auth_user_id=p_user_id AND (status<>'active' OR deleted_at IS NOT NULL));
$fn$;
create or replace function public.farm_v2_resolve_verified_wallet_owner(p_user_id text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE v_owner uuid;
BEGIN
 BEGIN v_owner:=p_user_id::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END;
 IF v_owner IS NULL OR p_user_id<>v_owner::text THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_user_id)
 OR NOT public.farm_v2_identity_active(v_owner)
 OR NOT EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id=v_owner AND status='active')
 THEN RETURN NULL; END IF;
 RETURN v_owner;
END; $$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
INSERT INTO auth.users(id) SELECT ('51000000-0000-4000-8000-00000000000'||i)::uuid FROM generate_series(1,3) i;
INSERT INTO core.users(auth_user_id,status) SELECT id,'active' FROM auth.users;
INSERT INTO public.core_wallets(owner_id) SELECT id FROM auth.users;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
SELECT id::text,'{}','{"workshop":{"pots":[],"materials":{}}}','{}','{}','{}' FROM auth.users;
SELECT terrace_chest.award_seeded(id,'51000000-2000-4000-8000-000000000000','rank',i::smallint,'X',0,CASE i WHEN 1 THEN 0 WHEN 2 THEN 1000 ELSE 2500 END,0,0)
 FROM auth.users CROSS JOIN generate_series(1,3) i WHERE id='51000000-0000-4000-8000-000000000001';
SELECT terrace_chest.award_seeded(id,'51000000-2000-4000-8000-000000000001','rank',i::smallint,'X',0,CASE i WHEN 1 THEN 0 ELSE 9000 END,0,0)
 FROM auth.users CROSS JOIN generate_series(1,2) i WHERE id='51000000-0000-4000-8000-000000000003';