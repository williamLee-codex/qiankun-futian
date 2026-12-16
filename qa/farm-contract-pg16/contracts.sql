\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'farm_contract_pg16' OR inet_server_addr() <> '127.0.0.1'::inet
     OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir ../../lib/db/migrations/0017_farm_v2_merit.sql
\if :{?candidate}
\ir treasure-replay.review.sql
\endif
BEGIN;
DO $$
DECLARE
  a uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
  b uuid := 'a22788fa-204f-4a49-8a49-b5f2069e2d6d';
  r uuid := '1c437783-26f6-42fb-90c4-a7059eacff1a';
  s uuid := '8cf6b1f3-94cf-4f0a-9373-94ced6be3677';
  v jsonb;
BEGIN
  IF jsonb_array_length(public.farm_v2_terrace_fruit_shop_view(a)->'catalog') <> 24 THEN RAISE EXCEPTION 'CATALOG_COUNT'; END IF;
  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(a,r,'spirit-beast-food',1);
    RAISE EXCEPTION 'EXPECTED_BALANCE_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_BALANCE_INSUFFICIENT' THEN RAISE; END IF;
  END;
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,source) VALUES(a,100,'disposable');
  v := public.farm_v2_terrace_fruit_shop_order(a,r,'spirit-beast-food',14);
  IF (v->'balance'->>'zhuguo')::int <> 30 OR v IS DISTINCT FROM public.farm_v2_terrace_fruit_shop_order(a,r,'spirit-beast-food',14)
     OR (public.farm_v2_terrace_fruit_shop_view(b)->'balance'->>'zhuguo')::int <> 0
  THEN RAISE EXCEPTION 'FRUIT_BALANCE_REPLAY'; END IF;
  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(a,s,'spirit-beast-food',1);
    RAISE EXCEPTION 'EXPECTED_STOCK_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_FRUIT_STOCK_EXHAUSTED' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.farm_v2_terrace_treasure_display_edit(a,r,1,'01');
    RAISE EXCEPTION 'EXPECTED_OWNERSHIP_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_TREASURE_NOT_OWNED' THEN RAISE; END IF;
  END;
  INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece) VALUES(a,'01');
  v := public.farm_v2_terrace_treasure_display_edit(a,r,1,'01');
  IF v->'slots' IS DISTINCT FROM '["01",null,null]'::jsonb THEN RAISE EXCEPTION 'TREASURE_FIRST_SNAPSHOT'; END IF;
  BEGIN
    PERFORM public.farm_v2_terrace_treasure_display_edit(a,s,2,'01');
    RAISE EXCEPTION 'EXPECTED_DUPLICATE_REJECTION';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FARM_TREASURE_PIECE_IN_USE' THEN RAISE; END IF;
  END;
  IF public.farm_v2_terrace_treasure_display_edit(a,s,1,NULL)->'slots' IS DISTINCT FROM '[null,null,null]'::jsonb
  THEN RAISE EXCEPTION 'TREASURE_REMOVE_SHAPE'; END IF;
  IF v IS DISTINCT FROM public.farm_v2_terrace_treasure_display_edit(a,r,1,'01')
  THEN RAISE EXCEPTION 'TREASURE_REPLAY_SHAPE'; END IF;
  IF public.farm_v2_terrace_treasure_snapshot(b)->'owned' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'TREASURE_OWNER_ISOLATION'; END IF;
  IF (SELECT count(*) FROM public.farm_v2_terrace_treasure_edits WHERE user_id=a) <> 2
  THEN RAISE EXCEPTION 'TREASURE_REPLAY_MUTATION'; END IF;

  BEGIN
    PERFORM public.farm_v2_merit_wallet(a);
    RAISE EXCEPTION 'EXPECTED_WALLET_UNAVAILABLE';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'MERIT_WALLET_UNAVAILABLE' THEN RAISE; END IF;
  END;
  v := public.farm_v2_merit_record_donation(a,r,100,100,'2026-12-01',0,now());
  IF v IS DISTINCT FROM public.farm_v2_merit_record_donation(a,r,100,100,'2026-12-01',0,now())
     OR jsonb_array_length(public.farm_v2_merit_donations(a)) <> 1
     OR public.farm_v2_merit_donations(b) <> '[]'::jsonb THEN RAISE EXCEPTION 'MERIT_LEDGER_REPLAY'; END IF;
END $$;
SET LOCAL ROLE farm_v2_runtime;
DO $$
BEGIN
  -- Document candidate's native role blockage without simulating legitimate grants.
  IF jsonb_array_length(public.farm_v2_terrace_fruit_shop_view('9dee1880-b830-407e-8f88-d9841766a20a')->'catalog') <> 0
  THEN RAISE EXCEPTION 'RUNTIME_RLS_CHANGED_REVIEW_CONTRACT'; END IF;
  BEGIN
    PERFORM public.farm_v2_terrace_treasure_display_edit('9dee1880-b830-407e-8f88-d9841766a20a','fc517ac8-66f3-40c4-a452-b19ef7308cb0',1,NULL);
    RAISE EXCEPTION 'EXPECTED_TREASURE_RUNTIME_RLS_FAILURE';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.farm_v2_merit_record_mountain('9dee1880-b830-407e-8f88-d9841766a20a',1,now());
    RAISE EXCEPTION 'EXPECTED_RUNTIME_RLS_FAILURE';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
\echo FARM_SCOPED_LEDGER_CONTRACT_PASS_RUNTIME_RLS_BLOCKED