-- Activate only after the exact API and UI candidate are ready. The previous
-- UI advertised Yellow → Mystic for the Mystic charm. Its old endpoint may
-- recover an already-completed receipt, but must never start a new upgrade.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION farm_v2_rewards.upgrade_mystic_pot(p_user text,p_request text,p_pot text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_receipt jsonb;
BEGIN
 IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_pot IS NULL OR p_pot !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RAISE EXCEPTION 'INVALID_FARM_MYSTIC_POT_UPGRADE';
 END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN
  RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY';
 END IF;
 SELECT response INTO v_receipt FROM public.farm_v2_mutation
 WHERE user_id=p_user AND request_id=p_request AND action='WORKSHOP:mystic_upgrade:'||p_pot
 AND transaction_state='COMPLETED' AND response IS NOT NULL;
 IF FOUND THEN RETURN v_receipt; END IF;
 -- Old cached API recognizes this conflict even before its own deployment.
 RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE';
END $$;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.upgrade_planter_pot(text,text,text,text),farm_v2_rewards.read_planter_upgrades(text)
 TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.upgrade_mystic_pot(text,text,text) TO farm_v2_runtime;
COMMIT;
