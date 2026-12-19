BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Source of supply: the immutable species-6 cycle-delivery voucher awards.
-- Redemption is not a talisman operation and does not use any yellow balance.
CREATE TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend (
  owner_id uuid NOT NULL,
  request_id uuid NOT NULL,
  reward jsonb NOT NULL CHECK(jsonb_typeof(reward)='object' AND reward->>'grade' IS NOT DISTINCT FROM '地'),
  spent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id,request_id)
);
ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_rewards.chaos_crystal_earth_voucher_spend FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(p_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path='' AS $balance$
  SELECT
    (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=p_owner)
    - (SELECT count(*) FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=p_owner)
$balance$;

CREATE FUNCTION farm_v2_rewards.read_earth_pot_voucher_balance(p_user text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE v_owner uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user);
BEGIN
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
  RETURN jsonb_build_object('status','ready','quantity',farm_v2_rewards.earth_pot_voucher_quantity(v_owner));
END $read$;

-- Caller supplies the identity already authenticated by the Farm API.
-- The same player row serializes cycle delivery, redemption and pot recovery.
CREATE FUNCTION farm_v2_rewards.redeem_earth_pot_voucher(p_user text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $redeem$
DECLARE
  v_player public.farm_v2_player_state%ROWTYPE;
  v_owner uuid; v_receipt jsonb; v_warehouse jsonb; v_workshop jsonb; v_now timestamptz;
BEGIN
  IF p_request IS NULL THEN RETURN jsonb_build_object('status','invalid_request'); END IF;
  SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

  SELECT reward INTO v_receipt FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend
    WHERE owner_id=v_owner AND request_id=p_request;
  IF FOUND THEN RETURN jsonb_build_object('status','already_redeemed','reward',v_receipt); END IF;
  IF farm_v2_rewards.earth_pot_voucher_quantity(v_owner)<=0 THEN
    RETURN jsonb_build_object('status','missing_item');
  END IF;
  IF EXISTS (SELECT 1 FROM public.farm_v2_mutation
      WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
        AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
    RETURN jsonb_build_object('status','recovery_required');
  END IF;

  v_warehouse:=v_player.warehouse_state;
  IF jsonb_typeof(v_warehouse) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'FARM_EARTH_POT_INVALID_WORKSHOP';
  END IF;
  v_workshop:=coalesce(v_warehouse->'workshop',
    '{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}'::jsonb);
  IF jsonb_typeof(v_workshop) IS DISTINCT FROM 'object' OR
     jsonb_typeof(v_workshop->'pots') IS DISTINCT FROM 'array' OR
     jsonb_typeof(v_workshop->'materials') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'FARM_EARTH_POT_INVALID_WORKSHOP';
  END IF;
  v_now:=clock_timestamp();
  v_receipt:=jsonb_build_object('id',gen_random_uuid(),'species',1+floor(random()*6)::integer,
    'grade','地','displayed',false,'acquiredAt',floor(extract(epoch FROM v_now)*1000)::bigint);
  INSERT INTO farm_v2_rewards.chaos_crystal_earth_voucher_spend(owner_id,request_id,reward,spent_at)
    VALUES(v_owner,p_request,v_receipt,v_now);
  UPDATE public.farm_v2_player_state
    SET warehouse_state=jsonb_set(v_warehouse,'{workshop}',jsonb_set(v_workshop,'{pots}',
      (v_workshop->'pots')||jsonb_build_array(v_receipt))),updated_at=greatest(updated_at,v_now)
    WHERE user_id=p_user;
  RETURN jsonb_build_object('status','redeemed','reward',v_receipt);
END $redeem$;

REVOKE ALL ON FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(uuid),
  farm_v2_rewards.read_earth_pot_voucher_balance(text),
  farm_v2_rewards.redeem_earth_pot_voucher(text,uuid) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_earth_pot_voucher_balance(text),
  farm_v2_rewards.redeem_earth_pot_voucher(text,uuid) TO farm_v2_runtime;
COMMIT;
