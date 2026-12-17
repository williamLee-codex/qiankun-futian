INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES('b1000000-0000-4000-8000-000000000110','{}','{"workshop":{"pots":[],"keep":42},"seeds":{"1":3}}','{}','{}','{}');
INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES('b1000000-0000-4000-8000-000000000110',10000,10000,10000,'isolated-extension');
CREATE FUNCTION public.qa_fail_terrace_random_pot() RETURNS trigger LANGUAGE plpgsql AS $qa$
BEGIN
 IF current_setting('qa.fail_terrace_random_pot',true)='1' THEN RAISE EXCEPTION 'QA_PLANTER_WAREHOUSE_ROLLBACK'; END IF;
 RETURN NEW;
END $qa$;
CREATE TRIGGER qa_fail_terrace_random_pot BEFORE UPDATE ON public.farm_v2_player_state
 FOR EACH ROW EXECUTE FUNCTION public.qa_fail_terrace_random_pot();
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $orders$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000110'; lot record; id uuid; r jsonb; before_ jsonb;
 f uuid:='b1000000-0000-4000-8000-000000000111'; p uuid:='b1000000-0000-4000-8000-000000000112';
BEGIN
 r:=public.farm_v2_terrace_fruit_shop_order(a,p,'protection-talisman',2);
 IF r #>> '{cost,zhu}' IS DISTINCT FROM '30' OR public.farm_v2_terrace_fruit_shop_order(a,p,'protection-talisman',2) IS DISTINCT FROM r
 THEN RAISE EXCEPTION 'FRUIT_PROTECTION_APPROVED_PRICE_OR_REPLAY'; END IF;
 FOR lot IN SELECT * FROM (VALUES('random-yellow-planter','黃',2),('random-mystic-planter','玄',1),
 ('random-earth-planter','地',1),('random-heaven-planter','天',1)) x(sku,grade,n)
 LOOP
  id:=gen_random_uuid(); r:=public.farm_v2_terrace_fruit_shop_order(a,id,lot.sku,lot.n);
  IF jsonb_array_length(r#>'{delivery,pots}') IS DISTINCT FROM lot.n
  OR EXISTS(SELECT FROM jsonb_array_elements(r#>'{delivery,pots}') x WHERE x->>'grade' IS DISTINCT FROM lot.grade
    OR x->>'species' NOT IN('1','2','3','4','5','6') OR x->>'displayed' IS DISTINCT FROM 'false')
  OR r IS DISTINCT FROM public.farm_v2_terrace_fruit_shop_order(a,id,lot.sku,lot.n)
  THEN RAISE EXCEPTION 'FRUIT_PLANTER_NATIVE_RECEIPT_OR_REPLAY'; END IF;
 END LOOP;
 SELECT public.farm_v2_terrace_fruit_shop_view(a)->'balance' INTO before_;
 PERFORM set_config('qa.fail_terrace_random_pot','1',true);
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(a,f,'random-yellow-planter',1);
  RAISE EXCEPTION 'PLANTER_LATE_FAILURE_IGNORED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'QA_PLANTER_WAREHOUSE_ROLLBACK' THEN RAISE; END IF;
 END;
 IF public.farm_v2_terrace_fruit_shop_view(a)->'balance' IS DISTINCT FROM before_
 THEN RAISE EXCEPTION 'PLANTER_LATE_FAILURE_DEBIT'; END IF;
 PERFORM set_config('qa.fail_terrace_random_pot','0',true);
 r:=public.farm_v2_terrace_fruit_shop_order(a,f,'random-yellow-planter',1);
 IF r #>> '{delivery,pots,0,grade}' IS DISTINCT FROM '黃' THEN RAISE EXCEPTION 'PLANTER_RETRY_FAILED'; END IF;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(a,gen_random_uuid(),'earth-upgrade-talisman',1);
  RAISE EXCEPTION 'EARTH_UPGRADE_WITHOUT_NATIVE_CONSUMER';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_FULFILLMENT_UNAVAILABLE' THEN RAISE; END IF;
 END;
END $orders$;
RESET SESSION AUTHORIZATION;
DO $assets$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000110'; s jsonb;
BEGIN
 SELECT warehouse_state INTO s FROM public.farm_v2_player_state WHERE user_id=a::text;
 IF jsonb_array_length(s#>'{workshop,pots}')<>6 OR s#>>'{workshop,keep}' IS DISTINCT FROM '42'
 OR s#>>'{seeds,1}' IS DISTINCT FROM '3'
 OR (SELECT count(DISTINCT p->>'id') FROM jsonb_array_elements(s#>'{workshop,pots}') p)<>6
 OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=a)<>6
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND item_id='farm_protection_1h' AND quantity=2)<>1
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_protection_1h') IS DISTINCT FROM 2
 THEN RAISE EXCEPTION 'FRUIT_DELIVERY_ATOMIC_ASSET_OR_STATE_DRIFT'; END IF;
END $assets$;
SELECT 'FARM_FRUIT_APPROVED_PERIODIC_NATIVE_DELIVERY_PG16_PASS';
