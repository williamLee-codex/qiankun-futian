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
\ir fruit-fulfillment.review.sql
DO $$
DECLARE
  buyer uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  x public.farm_v2_terrace_fruit_catalog%ROWTYPE;
  request_key uuid; receipt jsonb; before_balance jsonb;
  grants integer := 0; refused integer := 0;
  before_storage jsonb;
  blocked constant text[] := ARRAY[
    'protection-talisman','random-yellow-planter','random-mystic-planter',
    'random-earth-planter','earth-upgrade-talisman','chaos-crystal',
    'random-heaven-planter','select-heaven-planter','random-saint-planter',
    'select-saint-planter','random-divine-planter'
  ];
BEGIN
  INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
    VALUES (buyer::text,'{}','{"workshop":{"petFood":0,"materials":{"蘊靈砂":0,"九霄玉髓":0},"pots":[]}}','{}','{}','{}');
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
    VALUES(buyer,50000,50000,50000,'disposable-catalog');
  FOR x IN SELECT * FROM public.farm_v2_terrace_fruit_catalog ORDER BY ordinal LOOP
    request_key := gen_random_uuid();
    before_balance := public.farm_v2_terrace_fruit_shop_balance_at(buyer,now());
    IF x.sku=ANY(blocked) THEN
      SELECT warehouse_state INTO before_storage FROM public.farm_v2_player_state WHERE user_id=buyer::text;
      BEGIN
        PERFORM pg_temp.fruit_fulfillment_proof(buyer,request_key,x.sku,1);
        RAISE EXCEPTION 'UNCONFIRMED_ITEM_WAS_ORDERED: %', x.sku;
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_FULFILLMENT_UNAVAILABLE' THEN RAISE; END IF;
      END;
      IF before_balance IS DISTINCT FROM public.farm_v2_terrace_fruit_shop_balance_at(buyer,now())
         OR before_storage IS DISTINCT FROM (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=buyer::text)
         OR EXISTS(SELECT 1 FROM public.farm_v2_terrace_fruit_orders WHERE user_id=buyer AND request_id=request_key)
      THEN RAISE EXCEPTION 'REJECTED_ITEM_LEFT_SIDE_EFFECT: %', x.sku; END IF;
      refused := refused+1;
    ELSE
      receipt := pg_temp.fruit_fulfillment_proof(buyer,request_key,x.sku,1);
      IF receipt->>'fulfilled' IS DISTINCT FROM 'true'
         OR receipt IS DISTINCT FROM pg_temp.fruit_fulfillment_proof(buyer,request_key,x.sku,1)
         OR public.farm_v2_terrace_fruit_shop_balance_at(buyer,now()) IS DISTINCT FROM jsonb_build_object(
          'zhuguo',(before_balance->>'zhuguo')::integer-x.zhu,
          'putiguo',(before_balance->>'putiguo')::integer-x.bodhi,
          'zaohuaguo',(before_balance->>'zaohuaguo')::integer-x.creation)
      THEN RAISE EXCEPTION 'ORDER_OR_REPLAY_MISMATCH: %', x.sku; END IF;
      grants := grants+1;
    END IF;
  END LOOP;
  IF grants<>13 OR refused<>11
     OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=buyer)<>13
     OR public.farm_v2_terrace_treasure_snapshot(buyer)->'owned' IS DISTINCT FROM '["01","02","03","04","05","06"]'::jsonb
     OR (SELECT count(*) FROM public.farm_v2_consumable_balances WHERE user_id=buyer::text AND quantity=1)<>4
     OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=buyer::text AND quantity=1)<>4
     OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=buyer::text)
        IS DISTINCT FROM '{"workshop":{"petFood":1,"materials":{"蘊靈砂":1,"九霄玉髓":1},"pots":[]}}'::jsonb
  THEN RAISE EXCEPTION 'FRUIT_CATALOG_COVERAGE_OR_STOCK_MISMATCH'; END IF;
END $$;
ROLLBACK;
\echo FRUIT_CATALOG_24_PASS fulfilled=13 rejected_no_debit=11 treasure_ownership=6