-- Add only an RPC; do not rewrite existing arms, bindings, or receipts.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE FUNCTION farm_v2_rewards.arm_double_harvest_all(p_user text,p_request text)
RETURNS integer[] LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plot record; armed_ids integer[]:=ARRAY[]::integer[]; at_time timestamptz;
BEGIN
 IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
   RAISE EXCEPTION 'INVALID_FARM_TALISMAN';
 END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN
   RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY';
 END IF;
 PERFORM 1 FROM public.farm_v2_mutation m
 WHERE m.user_id=p_user AND m.request_id=p_request AND m.action='TALISMAN:double_harvest:all'
   AND m.transaction_state='PENDING' AND m.response IS NULL
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_MUTATION_REQUIRED'; END IF;
 PERFORM 1 FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_PLAYER_STATE_NOT_FOUND'; END IF;

 -- Only the crops present when the charm is used are armed. Plot order
 -- matches other multi-field mutations and old active effects are preserved.
 FOR plot IN
   SELECT p.land_id,p.planted_at,p.planted_quantity
   FROM public.farm_v2_land p
   WHERE p.user_id=p_user AND p.land_id BETWEEN 1 AND 5 AND p.access_active
     AND p.lifecycle IN ('GROWING','MATURE') AND p.planted_at IS NOT NULL AND p.planted_quantity>0
   ORDER BY p.land_id FOR UPDATE OF p
 LOOP
   INSERT INTO public.farm_v2_double_harvest_arm AS x(user_id,land_id,planted_at,original_quantity)
   VALUES(p_user,plot.land_id,plot.planted_at,plot.planted_quantity)
   ON CONFLICT(user_id,land_id) DO UPDATE SET planted_at=excluded.planted_at,
     original_quantity=excluded.original_quantity,armed_at=clock_timestamp()
   WHERE x.planted_at<>excluded.planted_at;
   IF FOUND THEN armed_ids:=array_append(armed_ids,plot.land_id); END IF;
 END LOOP;
 IF cardinality(armed_ids)=0 THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_ELIGIBLE_LANDS'; END IF;

 -- Arming, stock, ledger, and the existing successful-mutation event all
 -- commit together. Any failed debit or business error rolls back every arm.
 at_time:=clock_timestamp();
 UPDATE public.farm_v2_consumable_balances
 SET quantity=quantity-1,updated_at=at_time
 WHERE user_id=p_user AND item_id='double_harvest' AND quantity>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_STOCK'; END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_user,'double_harvest',-1,'talisman_use',p_request,at_time);
 RETURN armed_ids;
END $$;

REVOKE ALL ON FUNCTION farm_v2_rewards.arm_double_harvest_all(text,text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.arm_double_harvest_all(text,text) TO farm_v2_runtime;
COMMIT;
