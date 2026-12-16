\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'farm_fruit_fulfillment_pg16'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\i :stock_slice
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir fruit-order-intent.review.sql
BEGIN;
\if :{?candidate}
\ir fruit-fulfillment.review.sql
\else
\i :prior_kernel
\endif
DO $$
DECLARE
  buyer uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  alt uuid := 'a22788fa-204f-4a49-8a49-b5f2069e2d6d';
  stock jsonb := '{"workshop":{"petFood":3,"materials":{"蘊靈砂":2,"九霄玉髓":3},"formations":[{"id":"keep"}]}}';
  receipt jsonb; balance_before jsonb;
  test_sku text; test_item text; k uuid;
  n integer := 0;
BEGIN
  INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
    VALUES (buyer::text,'{}',stock,'{}','{}','{}'),(alt::text,'{}',stock,'{}','{}','{}');
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source) VALUES (buyer,5000,5000,5000,'disposable');
  FOR test_sku,test_item IN VALUES
    ('double-harvest-talisman','double_harvest'),('instant-harvest-talisman','instant_harvest'),
    ('yellow-upgrade-talisman','yellow_upgrade'),('mystic-upgrade-talisman','mystic_upgrade')
  LOOP
    k := gen_random_uuid();
    receipt := pg_temp.fruit_fulfillment_proof(buyer,k,test_sku,2);
    IF receipt IS DISTINCT FROM pg_temp.fruit_fulfillment_proof(buyer,k,test_sku,2)
       OR NOT EXISTS (SELECT 1 FROM public.farm_v2_consumable_balances b WHERE b.user_id=buyer::text AND b.item_id=test_item AND b.quantity=2)
       OR (SELECT count(*) FROM public.farm_v2_consumable_ledger l WHERE l.user_id=buyer::text AND l.source_key=k::text AND l.quantity=2) <> 1
    THEN RAISE EXCEPTION 'TALISMAN_BALANCE_OR_REPLAY'; END IF;
    n := n+1;
  END LOOP;
  IF n<>4 THEN RAISE EXCEPTION 'MISSING_TALISMAN_CASE'; END IF;

  FOR test_sku IN VALUES ('spirit-sand'),('sky-jade') LOOP
    k := gen_random_uuid();
    receipt := pg_temp.fruit_fulfillment_proof(buyer,k,test_sku,2);
    IF receipt IS DISTINCT FROM pg_temp.fruit_fulfillment_proof(buyer,k,test_sku,2)
    THEN RAISE EXCEPTION 'MATERIAL_REPLAY'; END IF;
  END LOOP;
  IF (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=buyer::text)
       IS DISTINCT FROM jsonb_set(jsonb_set(stock,'{workshop,materials,蘊靈砂}','4'),'{workshop,materials,九霄玉髓}','5')
     OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=alt::text) IS DISTINCT FROM stock
     OR EXISTS(SELECT 1 FROM public.farm_v2_consumable_balances WHERE user_id=alt::text)
  THEN RAISE EXCEPTION 'MATERIAL_STOCK_OR_ISOLATION'; END IF;

  UPDATE public.farm_v2_consumable_balances SET quantity=2147483647
    WHERE user_id=buyer::text AND public.farm_v2_consumable_balances.item_id='double_harvest';
  balance_before := public.farm_v2_terrace_fruit_shop_balance_at(buyer,now());
  k := gen_random_uuid();
  BEGIN
    PERFORM pg_temp.fruit_fulfillment_proof(buyer,k,'double-harvest-talisman',1);
    RAISE EXCEPTION 'EXPECTED_TALISMAN_LIMIT';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_WAREHOUSE_LIMIT' THEN RAISE; END IF;
  END;
  IF public.farm_v2_terrace_fruit_shop_balance_at(buyer,now()) IS DISTINCT FROM balance_before
     OR EXISTS(SELECT 1 FROM public.farm_v2_consumable_ledger WHERE source_key=k::text)
     OR EXISTS(SELECT 1 FROM public.farm_v2_terrace_fruit_orders WHERE request_id=k)
  THEN RAISE EXCEPTION 'TALISMAN_OVERFLOW_LEFT_DEBIT'; END IF;
END $$;
ROLLBACK;
\echo FRUIT_CANONICAL_MATERIALS_AND_TALISMANS_PASS