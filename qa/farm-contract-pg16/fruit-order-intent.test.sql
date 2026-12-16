\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'farm_fruit_intent_pg16' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\if :{?candidate}
\ir fruit-order-intent.review.sql
\endif
BEGIN;
DO $$
DECLARE
  buyer uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  other uuid := 'a22788fa-204f-4a49-8a49-b5f2069e2d6d';
  k uuid := '1c437783-26f6-42fb-90c4-a7059eacff1a';
  original jsonb;
BEGIN
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,source)
    VALUES (buyer,100,'disposable'),(other,100,'disposable');
  original := public.farm_v2_terrace_fruit_shop_order(buyer,k,'spirit-beast-food',1);
  IF original IS DISTINCT FROM public.farm_v2_terrace_fruit_shop_order(buyer,k,'spirit-beast-food',1)
  THEN RAISE EXCEPTION 'MATCHING_REPLAY_CHANGED'; END IF;
  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,k,'spirit-beast-food',2);
    RAISE EXCEPTION 'FRUIT_CHANGED_QUANTITY_REPORTED_SUCCESS';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_REQUEST_MISMATCH' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,k,'changed-order',1);
    RAISE EXCEPTION 'FRUIT_CHANGED_SKU_REPORTED_SUCCESS';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_REQUEST_MISMATCH' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=buyer) <> 1
     OR (public.farm_v2_terrace_fruit_shop_balance_at(buyer,now())->>'zhuguo')::int <> 95
  THEN RAISE EXCEPTION 'CHANGED_REPLAY_AFFECTED_BALANCE'; END IF;
  PERFORM public.farm_v2_terrace_fruit_shop_order(other,k,'spirit-beast-food',2);
  IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE request_id=k) <> 2
     OR (public.farm_v2_terrace_fruit_shop_balance_at(other,now())->>'zhuguo')::int <> 90
  THEN RAISE EXCEPTION 'ACTOR_ISOLATION_REGRESSED'; END IF;
END $$;
ROLLBACK;
\echo FRUIT_ORDER_INTENT_CONTRACT_PASS