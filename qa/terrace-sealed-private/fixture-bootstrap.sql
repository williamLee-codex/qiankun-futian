CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE farm_v2_runtime NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA core;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE core.users(auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id),status text NOT NULL);
CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY,status text NOT NULL);
CREATE TABLE public.farm_v2_player_state(user_id text PRIMARY KEY);
-- Deliberately scoped identity stub: this fixture tests sealed storage,
-- not the production Core bridge or real wallet eligibility.
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_actor text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $f$
 SELECT w.owner_id FROM public.core_wallets w JOIN core.users u ON u.auth_user_id=w.owner_id
 JOIN public.farm_v2_player_state f ON f.user_id=p_actor
 WHERE w.owner_id::text=p_actor AND w.status='active' AND u.status='active'
$f$;
