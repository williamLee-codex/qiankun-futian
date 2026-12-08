BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION farm_v2_rewards.read_consumables(p_user_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN public.farm_v2_resolve_verified_wallet_owner(p_user_id) IS NULL
 THEN jsonb_build_object('status','unverified_identity')
 ELSE (SELECT jsonb_build_object('status','ready','items',jsonb_object_agg(ids.item,COALESCE(b.quantity,0)))
       FROM (VALUES ('farm_protection_1h'),('double_harvest'),('instant_harvest'),('yellow_upgrade'),('mystic_upgrade')) ids(item)
       LEFT JOIN public.farm_v2_consumable_balances b ON b.user_id=p_user_id AND b.item_id=ids.item)
 END
$$;
REVOKE ALL ON FUNCTION farm_v2_rewards.read_consumables(text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_consumables(text) TO farm_v2_runtime;
COMMIT;
