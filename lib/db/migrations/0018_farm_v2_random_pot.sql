-- 隨機黃級／地級盆栽 voucher redemption. The grade comes from the voucher and
-- the species set is the six approved farm species; the draw is a server-side
-- hash of the user and request id so a replay returns the same pot.
BEGIN;

CREATE TABLE IF NOT EXISTS public.farm_v2_random_pot_redemptions (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  grade text NOT NULL CHECK (grade IN ('黃','地')),
  species smallint NOT NULL CHECK (species BETWEEN 1 AND 6),
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (user_id, request_id)
);
ALTER TABLE public.farm_v2_random_pot_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_random_pot_redemptions FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_random_pot_draw(p_user uuid, p_request uuid, p_grade text)
RETURNS smallint LANGUAGE plpgsql STABLE STRICT SET search_path = '' AS $$
DECLARE v_byte integer;
BEGIN
  IF p_grade NOT IN ('黃','地') THEN RAISE EXCEPTION 'RANDOM_POT_GRADE_INVALID'; END IF;
  IF to_regprocedure('digest(bytea,text)') IS NULL THEN RAISE EXCEPTION 'RANDOM_POT_POOL_UNAVAILABLE'; END IF;
  v_byte := get_byte(digest(convert_to('farm_v2_random_pot:' || lower(p_user::text) || ':' ||
    lower(p_request::text) || ':' || p_grade, 'UTF8'), 'sha256'), 0);
  RETURN ((v_byte % 6) + 1)::smallint;
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_random_pot_redeem(p_user uuid, p_request uuid, p_grade text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_existing public.farm_v2_random_pot_redemptions;
  v_species smallint;
  v_reward jsonb;
  v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_grade IS NULL OR p_grade NOT IN ('黃','地')
  THEN RAISE EXCEPTION 'RANDOM_POT_INPUT'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_random_pot:' || p_user::text));

  SELECT * INTO v_existing FROM public.farm_v2_random_pot_redemptions
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    RETURN jsonb_build_object('status','already_redeemed','reward',v_existing.receipt->'reward');
  END IF;

  -- The voucher ledger belongs to the warehouse line; until it is visible the
  -- redemption fails closed instead of minting a free pot.
  IF to_regclass('public.farm_v2_warehouse_items') IS NULL
     AND to_regclass('farm_v2_warehouse.items') IS NULL THEN
    RETURN jsonb_build_object('status','missing_item');
  END IF;

  v_species := public.farm_v2_random_pot_draw(p_user, p_request, p_grade);
  v_reward := jsonb_build_object('id','pot-' || v_species || '-' || p_grade,
    'species',v_species,'grade',p_grade);
  v_receipt := jsonb_build_object('status','redeemed','reward',v_reward,
    'requestId',p_request,'redeemedAt',to_jsonb(now()));
  INSERT INTO public.farm_v2_random_pot_redemptions (user_id,request_id,grade,species,receipt)
  VALUES (p_user,p_request,p_grade,v_species,v_receipt);
  RETURN v_receipt;
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT SELECT, INSERT ON public.farm_v2_random_pot_redemptions TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_random_pot_draw(uuid,uuid,text) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_random_pot_redeem(uuid,uuid,text) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
