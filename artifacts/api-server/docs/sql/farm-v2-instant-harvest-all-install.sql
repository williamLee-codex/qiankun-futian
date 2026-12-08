-- Additive aggregate instant-harvest RPCs. Keeps prior receipts and arms intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE FUNCTION farm_v2_rewards.consume_instant_harvest_all(p_user text,p_request text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE at_time timestamptz;
BEGIN
 IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN RAISE EXCEPTION 'INVALID_FARM_TALISMAN'; END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY'; END IF;
 PERFORM 1 FROM public.farm_v2_mutation m
 WHERE m.user_id=p_user AND m.request_id=p_request AND m.action='TALISMAN:instant_harvest:all'
 AND m.transaction_state='PENDING' AND m.response IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_MUTATION_REQUIRED'; END IF;
 at_time:=clock_timestamp();
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=at_time
 WHERE user_id=p_user AND item_id='instant_harvest' AND quantity>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_STOCK'; END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_user,'instant_harvest',-1,'talisman_use',p_request,at_time);
END $$;

CREATE FUNCTION farm_v2_rewards.finish_instant_harvest_double(p_user text,p_request text,p_land integer,p_now timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE bonus integer;
BEGIN
 IF p_land IS NULL OR p_land NOT BETWEEN 1 AND 6 OR p_now IS NULL
 OR NOT EXISTS (
   SELECT 1 FROM public.farm_v2_mutation m JOIN public.farm_v2_consumable_ledger l
   ON l.user_id=m.user_id AND l.source_key=m.request_id AND l.item_id='instant_harvest' AND l.source_type='talisman_use' AND l.quantity=-1
   WHERE m.user_id=p_user AND m.request_id=p_request AND m.action='TALISMAN:instant_harvest:all'
     AND m.transaction_state='PENDING' AND m.response IS NULL
     AND p_now BETWEEN l.created_at-interval '30 seconds' AND l.created_at
 ) THEN RAISE EXCEPTION 'FARM_HARVEST_MUTATION_REQUIRED'; END IF;
 DELETE FROM public.farm_v2_double_harvest_arm x USING public.farm_v2_land plot
 WHERE x.user_id=p_user AND x.land_id=p_land AND plot.user_id=x.user_id AND plot.land_id=x.land_id
 AND plot.planted_at=x.planted_at AND plot.access_active AND plot.lifecycle='GROWING'
 AND plot.matures_at>p_now AND plot.matures_at<=p_now+interval '4 hours'
 RETURNING x.original_quantity INTO bonus;
 RETURN COALESCE(bonus,0);
END $$;

REVOKE ALL ON FUNCTION farm_v2_rewards.consume_instant_harvest_all(text,text),farm_v2_rewards.finish_instant_harvest_double(text,text,integer,timestamptz) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.consume_instant_harvest_all(text,text),farm_v2_rewards.finish_instant_harvest_double(text,text,integer,timestamptz) TO farm_v2_runtime;
COMMIT;
