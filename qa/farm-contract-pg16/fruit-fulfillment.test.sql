\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'farm_fruit_fulfillment_pg16'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir fruit-order-intent.review.sql
BEGIN;
\if :{?candidate}
\ir fruit-fulfillment.review.sql
\endif
DO $$
DECLARE
  buyer uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  other_player uuid := 'a22788fa-204f-4a49-8a49-b5f2069e2d6d';
  food_key uuid := '1c437783-26f6-42fb-90c4-a7059eacff1a';
  piece_key uuid := 'f848ba80-46f9-44d9-b638-6992bf94677c';
  failure_key uuid := '49035ddd-279d-4fd4-a60d-db1b5707fd71';
  unsupported_key uuid := 'f657142b-190a-461d-8e60-0c5a9c09fdbf';
  legacy_key uuid := '949431d1-a7af-4b65-b863-5bf45b0cc792';
  receipt jsonb;
  original_storage jsonb := '{"workshop":{"petFood":3,"formations":[{"id":"test-kept"}]},"seeds":{"1":20}}';
  expected_after jsonb;
  pre_failure_balance jsonb;
BEGIN
  INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
    VALUES (buyer::text,'{}',original_storage,'{}','{}','{}'),(other_player::text,'{}',original_storage,'{}','{}','{}');
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source) VALUES
    (buyer,20000,20000,20000,'disposable'),(other_player,20000,20000,20000,'disposable');
  IF to_regprocedure('pg_temp.fruit_fulfillment_proof(uuid,uuid,text,integer)') IS NULL THEN
    PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,food_key,'spirit-beast-food',2);
    IF (SELECT warehouse_state #>> '{workshop,petFood}' FROM public.farm_v2_player_state WHERE user_id=buyer::text) = '3'
    THEN RAISE EXCEPTION 'ORDER_WITHOUT_WAREHOUSE_DELIVERY'; END IF;
    RAISE EXCEPTION 'UNEXPECTED_BASELINE_DELIVERY';
  END IF;

  receipt := pg_temp.fruit_fulfillment_proof(buyer,food_key,'spirit-beast-food',2);
  expected_after := jsonb_set(original_storage,'{workshop,petFood}','5');
  IF receipt IS DISTINCT FROM pg_temp.fruit_fulfillment_proof(buyer,food_key,'spirit-beast-food',2)
     OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=buyer::text) IS DISTINCT FROM expected_after
     OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=other_player::text) IS DISTINCT FROM original_storage
     OR (receipt #>> '{balance,zhuguo}')::int <> 19990
  THEN RAISE EXCEPTION 'WAREHOUSE_REPLAY_OR_ISOLATION'; END IF;

  receipt := pg_temp.fruit_fulfillment_proof(buyer,piece_key,'amethyst-tree',1);
  IF receipt IS DISTINCT FROM pg_temp.fruit_fulfillment_proof(buyer,piece_key,'amethyst-tree',1)
     OR public.farm_v2_terrace_treasure_snapshot(buyer)->'owned' IS DISTINCT FROM '["01"]'::jsonb
     OR public.farm_v2_terrace_treasure_snapshot(other_player)->'owned' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'TREASURE_OWNERSHIP_NOT_ATOMIC'; END IF;
  PERFORM public.farm_v2_terrace_treasure_display_edit(buyer,failure_key,1,'01');
  IF public.farm_v2_terrace_treasure_snapshot(buyer)->'slots' IS DISTINCT FROM '["01",null,null]'::jsonb
  THEN RAISE EXCEPTION 'TREASURE_NOT_USABLE'; END IF;

  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(expected_after,'{workshop,petFood}','9007199254740991')
    WHERE user_id=buyer::text;
  pre_failure_balance := public.farm_v2_terrace_fruit_shop_balance_at(buyer,now());
  BEGIN
    PERFORM pg_temp.fruit_fulfillment_proof(buyer,failure_key,'spirit-beast-food',1);
    RAISE EXCEPTION 'EXPECTED_CAPACITY_ERROR';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_WAREHOUSE_LIMIT' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM pg_temp.fruit_fulfillment_proof(buyer,unsupported_key,'random-yellow-planter',1);
    RAISE EXCEPTION 'EXPECTED_UNMAPPED_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_FULFILLMENT_UNAVAILABLE' THEN RAISE; END IF;
  END;
  IF public.farm_v2_terrace_fruit_shop_balance_at(buyer,now()) IS DISTINCT FROM pre_failure_balance
     OR EXISTS (SELECT 1 FROM public.farm_v2_terrace_fruit_orders WHERE user_id=buyer AND request_id IN(failure_key,unsupported_key))
  THEN RAISE EXCEPTION 'FAILED_DELIVERY_LEFT_DEBIT'; END IF;

  PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,legacy_key,'spirit-beast-food',1);
  BEGIN
    PERFORM pg_temp.fruit_fulfillment_proof(buyer,legacy_key,'spirit-beast-food',1);
    RAISE EXCEPTION 'LEGACY_ORDER_WAS_UNSAFELY_REGRANTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_FULFILLMENT_RECONCILIATION_REQUIRED' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
\echo FRUIT_CANONICAL_WAREHOUSE_AND_TREASURE_PROOF_PASS