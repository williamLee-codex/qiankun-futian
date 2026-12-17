-- Review-only; run exclusively on the isolated fixture DB, never production.
BEGIN;
DO $$ BEGIN
 IF current_setting('farm_v2.isolated_friend_roster_install',true) IS DISTINCT FROM 'approved-preview-fixture-only'
   OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
   OR to_regprocedure('public.farm_v2_effective_paid_crystals(uuid)') IS NULL
 THEN RAISE EXCEPTION 'ISOLATED_FRIEND_ROSTER_BASELINE_REQUIRED'; END IF;
END $$;
-- Only private synthetic pairs. No Core writers, bulk mutation or open-operation fence.
CREATE SCHEMA farm_v2_isolated_friend_roster;
REVOKE ALL ON SCHEMA farm_v2_isolated_friend_roster FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE farm_v2_isolated_friend_roster.pairs (
 user_a_id uuid NOT NULL REFERENCES auth.users(id),
 user_b_id uuid NOT NULL REFERENCES auth.users(id),
 status text NOT NULL CHECK(status IN ('active','blocked','pending')),
 PRIMARY KEY(user_a_id,user_b_id), CHECK (user_a_id<user_b_id)
);
CREATE INDEX ON farm_v2_isolated_friend_roster.pairs(user_b_id,user_a_id) WHERE status='active';
ALTER TABLE farm_v2_isolated_friend_roster.pairs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_isolated_friend_roster.pairs FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.farm_v2_read_friend_access(p_owner_id uuid,p_target_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF NOT coalesce(public.farm_v2_identity_active(p_owner_id),false) THEN RETURN jsonb_build_object('allowed',false); END IF;
 IF p_target_id IS NOT NULL THEN
  IF NOT coalesce(public.farm_v2_identity_active(p_target_id),false) OR NOT EXISTS(
    SELECT FROM farm_v2_isolated_friend_roster.pairs WHERE user_a_id=least(p_owner_id,p_target_id)
      AND user_b_id=greatest(p_owner_id,p_target_id) AND status='active')
  THEN RETURN jsonb_build_object('allowed',false); END IF;
  RETURN jsonb_build_object('allowed',true,'targetPaidCrystals',public.farm_v2_effective_paid_crystals(p_target_id));
 END IF;
 RETURN jsonb_build_object('friends',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',f.peer_id) ORDER BY f.peer_id)
   FROM (SELECT CASE WHEN p_owner_id=user_a_id THEN user_b_id ELSE user_a_id END peer_id
         FROM farm_v2_isolated_friend_roster.pairs WHERE p_owner_id IN (user_a_id,user_b_id) AND status='active') f
   WHERE public.farm_v2_identity_active(f.peer_id)),'[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.farm_v2_read_friend_access(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.farm_v2_read_friend_access(uuid,uuid) TO service_role;
COMMIT;
