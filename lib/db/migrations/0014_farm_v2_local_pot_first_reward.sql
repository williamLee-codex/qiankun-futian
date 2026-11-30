BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)')
      AND md5(prosrc) IN ('62c3b284eb6e17bd3207a938f8ec5cdb', '489872e7ff8a814ff0dc6ef0a126c069')
      AND prosecdef
  ) THEN
    RAISE EXCEPTION 'FARM_V2_LOCAL_COIN_FUNCTION_BASELINE_CHANGED';
  END IF;
END $guard$;

-- A first synthesis can credit the difference between its reward and cost.
CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin(p_user uuid,p_request text,p_amount integer,p_direction text,p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_amount IS NULL OR p_amount<=0
 OR p_direction IS NULL OR p_direction NOT IN ('credit','debit') OR p_reference IS NULL OR p_reason IS NULL
 OR NOT ((p_direction='debit' AND p_reason IN ('farm_seed_purchase','farm_pot_synthesis','farm_decor_purchase','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_v2_land_unlock'))
 OR (p_direction='credit' AND p_reason IN ('farm_crop_exchange','farm_mission_reward','farm_pot_synthesis'))) THEN
 RAISE EXCEPTION 'INVALID_FARM_WALLET_OPERATION'; END IF;
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 SELECT * INTO w FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='op:'||p_request;
 IF FOUND THEN
  IF (e.amount,e.direction,e.reason,e.reference) IS DISTINCT FROM (p_amount,p_direction,p_reason,p_reference) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('id',e.id,'duplicate',true,'coins',w.balance);
 END IF;
 IF p_direction='debit' AND w.balance<p_amount THEN RAISE EXCEPTION 'FARM_COIN_INSUFFICIENT'; END IF;
 UPDATE farm_v2_bank.wallets SET balance=balance+CASE WHEN p_direction='credit' THEN p_amount ELSE -p_amount END,updated_at=now() WHERE user_id=p_user RETURNING * INTO w;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference) VALUES(p_user,'op:'||p_request,p_amount,p_direction,p_reason,p_reference) RETURNING * INTO e;
 RETURN jsonb_build_object('id',e.id,'duplicate',false,'coins',w.balance);
END; $$;

COMMIT;
