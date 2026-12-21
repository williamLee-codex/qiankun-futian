CREATE FUNCTION pg_temp.fail_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.source_type='farm_v2_terrace_tian_gong_buy' OR NEW.source_type='farm_v2_terrace_tian_gong_use'
 THEN RAISE EXCEPTION 'SYNTHETIC_LATE_LEDGER_FAILURE'; END IF; RETURN NEW;
END $$;
DO $$
DECLARE a uuid:='31000000-0000-4000-8000-000000000001'; team uuid:='30000000-0000-4000-8000-000000000001';
 at1 timestamptz:='2026-12-14 09:30+08'; w date:='2026-12-14'; r jsonb; token text; retry uuid; k uuid;
 original_wallet jsonb; before_balances jsonb; before_orders bigint; before_uses bigint;
BEGIN
 FOR token IN SELECT id FROM farm_v2_terrace.tian_gong_catalog ORDER BY id LOOP
  retry:=gen_random_uuid();
  r:=farm_v2_terrace.tian_gong_redeem_at(a,retry,token,1,w,at1);
  PERFORM pg_temp.good(r->>'status'='ok' AND r->>'native_bag_connected'='true' AND r->>'native_owned'='1'
   AND r->>'native_item'='farm_tian_gong_'||lower(token),'purchase into native bag '||token);
  PERFORM pg_temp.good(farm_v2_terrace.tian_gong_redeem_at(a,retry,token,1,w,at1)=r,'replay same native receipt '||token);
 END LOOP;
 r:=farm_v2_terrace.tian_gong_status_at(a,at1);
 PERFORM pg_temp.good(jsonb_array_length(r->'items')=12 AND NOT EXISTS(
  SELECT FROM jsonb_array_elements(r->'items') b WHERE b->>'native_owned'<>'1' OR b->>'native_bag_connected'<>'true'),
 'true native quantities for all twelve');
 PERFORM pg_temp.good((farm_v2_terrace.tian_gong_native_bag(a)->'items'->>'farm_protection_1h')='1'
 AND (farm_v2_terrace.tian_gong_native_bag(a)->'items'->>'farm_tian_gong_t12')='1'
 AND (farm_v2_terrace.tian_gong_native_bag('31000000-0000-4000-8000-000000000002')->'items')='{}'::jsonb
 AND NOT has_function_privilege('authenticated','farm_v2_terrace.tian_gong_native_bag(uuid)','EXECUTE'),
 'one native bag projection, owner separated, anonymous client access denied');
 PERFORM pg_temp.good((SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_type='farm_v2_terrace_tian_gong_buy')=12,
 'no duplicate credit ledger rows');
 retry:=gen_random_uuid();
 r:=farm_v2_terrace.tian_gong_debit_proof_at(a,retry,team,'T03',at1);
 PERFORM pg_temp.good(r->>'native_owned'='0' AND r->>'effects_enabled'='false' AND r->>'ledger_owned'='0',
 'usage deducts exact same native item; does not claim effect');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_debit_proof_at(a,retry,team,'T03',at1)=r,'usage replay identical');
 PERFORM pg_temp.good((SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_type='farm_v2_terrace_tian_gong_use')=1,
 'consumption ledger records only one decrement');
 PERFORM pg_temp.good(NOT EXISTS(SELECT * FROM saved_balances EXCEPT SELECT * FROM public.farm_v2_consumable_balances)
 AND NOT EXISTS(SELECT * FROM saved_ledger EXCEPT SELECT * FROM public.farm_v2_consumable_ledger),
 'all previously existing old item rows unchanged by new activity');
 original_wallet:=farm_v2_terrace.fruit_shop_balance_at(a,at1);
 SELECT jsonb_object_agg(item_id,quantity) INTO before_balances FROM public.farm_v2_consumable_balances WHERE user_id=a::text;
 SELECT count(*) INTO before_orders FROM farm_v2_terrace.tian_gong_orders;
 SELECT count(*) INTO before_uses FROM farm_v2_terrace.tian_gong_usage;
 CREATE TRIGGER synthetic_fail_ledger BEFORE INSERT ON public.farm_v2_consumable_ledger FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_ledger();
 BEGIN
  PERFORM farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T01',1,w,at1);
  RAISE EXCEPTION 'expected late buy failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SYNTHETIC_LATE_LEDGER_FAILURE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM farm_v2_terrace.tian_gong_debit_proof_at(a,gen_random_uuid(),team,'T01',at1);
  RAISE EXCEPTION 'expected late use failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SYNTHETIC_LATE_LEDGER_FAILURE' THEN RAISE; END IF; END;
 DROP TRIGGER synthetic_fail_ledger ON public.farm_v2_consumable_ledger;
 PERFORM pg_temp.good(original_wallet=farm_v2_terrace.fruit_shop_balance_at(a,at1) AND before_balances=(
  SELECT jsonb_object_agg(item_id,quantity) FROM public.farm_v2_consumable_balances WHERE user_id=a::text)
  AND before_orders=(SELECT count(*) FROM farm_v2_terrace.tian_gong_orders) AND before_uses=(SELECT count(*) FROM farm_v2_terrace.tian_gong_usage),
 'late ledger failure rolls back fruit, native balances, orders and usage');
 -- An enclosing effects transaction may also fail after complete debit; the bag and receipt must roll back.
 BEGIN
  k:=gen_random_uuid();
  r:=farm_v2_terrace.tian_gong_debit_proof_at(a,k,team,'T01',at1);
  IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'debit failed before simulated effect'; END IF;
  RAISE EXCEPTION 'SYNTHETIC_EFFECT_FAILURE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SYNTHETIC_EFFECT_FAILURE' THEN RAISE; END IF; END;
 PERFORM pg_temp.good(NOT EXISTS(SELECT FROM public.farm_v2_consumable_ledger WHERE source_key=k::text)
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE request_id=k)
  AND 1=(SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t01'),
 'outer effect failure rolls back native item decrement and receipts');
 r:=farm_v2_terrace.redeem_periodic_fruit_at(a,gen_random_uuid(),'protection-talisman',1,'41000000-0000-4000-8000-000000000001',at1);
 PERFORM pg_temp.good(r->>'status'='ok'
 AND (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_protection_1h')=2,
 'old protection talisman still uses exact same bag path after upgrade');
END $$;
