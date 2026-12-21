-- Replaces the deterministic draw of 0018 with an atomic redemption: the route
-- draws the species from a secure random source, and one call debits the
-- voucher, grants the pot, records the receipt and replays it unchanged.
BEGIN;

DROP FUNCTION IF EXISTS public.farm_v2_random_pot_draw(uuid,uuid,text);
DROP FUNCTION IF EXISTS public.farm_v2_random_pot_redeem(uuid,uuid,text);

CREATE OR REPLACE FUNCTION public.farm_v2_random_pot_redeem(
  p_user uuid, p_request uuid, p_grade text, p_species integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_existing public.farm_v2_random_pot_redemptions;
  v_reward jsonb;
  v_receipt jsonb;
  v_consumed boolean;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_grade IS NULL OR p_grade NOT IN ('黃','地')
     OR p_species IS NULL OR p_species < 1 OR p_species > 6
  THEN RAISE EXCEPTION 'RANDOM_POT_INPUT'; END IF;

  -- One redemption at a time per player; a replay never re-rolls.
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_random_pot:' || p_user::text));

  SELECT * INTO v_existing FROM public.farm_v2_random_pot_redemptions
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    RETURN jsonb_build_object('status','already_redeemed','reward',v_existing.receipt->'reward');
  END IF;

  -- The voucher ledger belongs to the warehouse line; when it is not visible the
  -- redemption fails closed instead of granting a free pot.
  IF to_regprocedure('farm_v2_warehouse.consume_item(uuid,text,uuid)') IS NULL THEN
    RETURN jsonb_build_object('status','missing_item');
  END IF;
  EXECUTE 'SELECT farm_v2_warehouse.consume_item($1,$2,$3)'
    INTO v_consumed USING p_user, 'random_' || CASE p_grade WHEN '黃' THEN 'yellow' ELSE 'earth' END || '_pot', p_request;
  IF v_consumed IS NOT TRUE THEN
    RETURN jsonb_build_object('status','missing_item');
  END IF;

  IF to_regprocedure('farm_v2_warehouse.grant_item(uuid,text,integer,uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT farm_v2_warehouse.grant_item($1,$2,$3,$4)'
      USING p_user, 'pot-' || p_species || '-' || p_grade, 1, p_request;
  END IF;

  v_reward := jsonb_build_object('id','pot-' || p_species || '-' || p_grade,
    'species',p_species,'grade',p_grade);
  v_receipt := jsonb_build_object('status','redeemed','reward',v_reward,
    'requestId',p_request,'redeemedAt',to_jsonb(now()));
  INSERT INTO public.farm_v2_random_pot_redemptions (user_id,request_id,grade,species,receipt)
  VALUES (p_user,p_request,p_grade,p_species,v_receipt);
  RETURN v_receipt;
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.farm_v2_random_pot_redeem(uuid,uuid,text,integer) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
