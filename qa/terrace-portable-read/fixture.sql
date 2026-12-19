CREATE SCHEMA auth;
CREATE SCHEMA core;
CREATE SCHEMA farm_v2_terrace_preview_guard;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE core.users(auth_user_id uuid PRIMARY KEY, status text NOT NULL, deleted_at timestamptz);
CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY, status text NOT NULL);
CREATE TABLE public.farm_v2_player_state(user_id text PRIMARY KEY);
CREATE TABLE farm_v2_terrace_preview_guard.target(
 singleton boolean PRIMARY KEY CHECK(singleton),project_id text NOT NULL,branch_id text NOT NULL,
 build_sha text NOT NULL,grid_count smallint[] NOT NULL,writes_enabled boolean NOT NULL DEFAULT false,
 CONSTRAINT target_project CHECK(project_id='cool-heart-51218275'),
 CONSTRAINT target_branch CHECK(branch_id='br-billowing-star-bi0jjh9p'),
 CONSTRAINT target_sha CHECK(build_sha ~ '^[0-9a-f]{40}$'),
 CONSTRAINT target_grid CHECK(grid_count=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120]::smallint[]),
 CONSTRAINT target_no_writes CHECK(NOT writes_enabled));
INSERT INTO farm_v2_terrace_preview_guard.target VALUES
 (true,'cool-heart-51218275','br-billowing-star-bi0jjh9p','bd66102d5ff0c0368bd85c75b16b2e5a4bfe4030',ARRAY[16,19,22,25,36,44,54,64,76,88,100,120],false);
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
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC,anon,authenticated,farm_terrace_664_preview;
