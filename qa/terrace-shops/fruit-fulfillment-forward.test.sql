\set ON_ERROR_STOP on
DO $local$
BEGIN
 IF current_database()<>'farm_fruit_fulfillment_forward_pg16'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'ISOLATED_PG16_ONLY'; END IF;
END $local$;
CREATE ROLE farm_v2_runtime NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\i :consumable_ddl
\if :{?forward_package}
BEGIN;
\i :forward_package
COMMIT;
\ir terrace-commerce-forward-package.test.sql
\quit
\endif
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir ../../lib/db/migrations/0021_farm_v2_terrace_treasure_ownership_on_order.sql

\set buyer 'b1000000-0000-4000-8000-000000000001'
\set other 'b1000000-0000-4000-8000-000000000002'
\set oldfood 'b1000000-0000-4000-8000-000000000010'
\set oldpiece 'b1000000-0000-4000-8000-000000000011'
\set food 'b1000000-0000-4000-8000-000000000020'
\set spell 'b1000000-0000-4000-8000-000000000021'
\set disabled 'b1000000-0000-4000-8000-000000000022'
\set overflow 'b1000000-0000-4000-8000-000000000023'
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES (:'buyer','{}','{"workshop":{"petFood":3,"materials":{"蘊靈砂":0,"九霄玉髓":0}},"keep":42}','{}','{}','{}'),
       (:'other','{}','{"workshop":{"petFood":9007199254740991}}','{}','{}','{}');
INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
VALUES(:'buyer',10000,10000,10000,'isolated-fixture'),(:'other',10000,10000,10000,'isolated-fixture');
SELECT public.farm_v2_terrace_fruit_shop_order(:'buyer',:'oldfood','spirit-beast-food',1);
SELECT public.farm_v2_terrace_fruit_shop_order(:'buyer',:'oldpiece','amethyst-tree',1);
CREATE TEMP TABLE exact_old_receipts AS SELECT request_id,receipt FROM public.farm_v2_terrace_fruit_orders;
\if :{?view_only}
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $legacy$
DECLARE buyer constant uuid:='b1000000-0000-4000-8000-000000000001';
BEGIN
 IF public.farm_v2_terrace_fruit_shop_view(buyer)->'catalog' IS DISTINCT FROM '[]'::jsonb
 OR public.farm_v2_terrace_treasure_snapshot(buyer)->'owned' IS DISTINCT FROM '[]'::jsonb
 THEN RAISE EXCEPTION 'LEGACY_RLS_FIXTURE_DID_NOT_REPRODUCE'; END IF;
END $legacy$;
RESET SESSION AUTHORIZATION;
\endif
\ir ../../lib/db/migrations/0023_farm_v2_terrace_fruit_fulfillment.sql
\if :{?view_only}
DO $acl$
BEGIN
 IF EXISTS (
  SELECT FROM (VALUES ('anon'),('authenticated')) r(role_name)
  WHERE has_function_privilege(r.role_name,'public.farm_v2_terrace_fruit_shop_view(uuid)','EXECUTE')
     OR has_function_privilege(r.role_name,'public.farm_v2_terrace_treasure_snapshot(uuid)','EXECUTE')
 ) THEN RAISE EXCEPTION 'READ_ACL_BROADENED'; END IF;
END $acl$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $view$
DECLARE
 buyer constant uuid:='b1000000-0000-4000-8000-000000000001';
 other constant uuid:='b1000000-0000-4000-8000-000000000002';
 shop jsonb:=public.farm_v2_terrace_fruit_shop_view(buyer);
 ownership jsonb:=public.farm_v2_terrace_treasure_snapshot(buyer);
BEGIN
 IF jsonb_array_length(shop->'catalog') IS DISTINCT FROM 24
 OR shop->'balance' IS NOT DISTINCT FROM (public.farm_v2_terrace_fruit_shop_view(other)->'balance')
 OR shop #>> '{balance,zhuguo}' IS NULL
 OR NOT EXISTS (SELECT FROM jsonb_array_elements(shop->'catalog') i
   WHERE i->>'sku'='spirit-beast-food' AND i->>'zhu'='5' AND i->>'soldInPeriod'='1'
     AND (i->>'remaining')::int=(i->>'stockCap')::int-1)
 OR NOT EXISTS (SELECT FROM jsonb_array_elements(shop->'catalog') i
   WHERE i->>'sku'='random-saint-planter' AND i->>'remaining'='0')
 OR ownership->'owned' IS DISTINCT FROM '["01"]'::jsonb
 OR ownership->'slots' IS DISTINCT FROM '[null,null,null]'::jsonb
 OR public.farm_v2_terrace_treasure_snapshot(other)->'owned' IS DISTINCT FROM '[]'::jsonb
 OR EXISTS(SELECT FROM public.farm_v2_terrace_fruit_catalog)
 OR EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership)
 THEN RAISE EXCEPTION 'READ_VIEW_CONTRACT_MISMATCH'; END IF;
END $view$;
RESET SESSION AUTHORIZATION;
\echo FRUIT_TREASURE_READ_PG16_PASS
\quit
\endif
\if :{?native_chest}
\ir terrace-native-chest.test.sql
\quit
\endif
\if :{?native_closed_package}
\ir terrace-native-closed-package.test.sql
\quit
\endif
\if :{?seat_marks}
\ir terrace-seat-mark-law.test.sql
\quit
\endif
\if :{?event_fruit}
\ir terrace-approved-event-fruit.test.sql
\quit
\endif
\if :{?earth_consumer}
\ir terrace-earth-upgrade.test.sql
\quit
\endif
\if :{?product_extension}
\ir terrace-approved-periodic-delivery.test.sql
\quit
\endif
\if :{?display_only}
\ir treasure-display-window.test.sql
\quit
\endif
\if :{?race_only}
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('b1000000-0000-4000-8000-000000000100','{}','{"workshop":{"petFood":3}}','{}','{}','{}');
INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
VALUES('b1000000-0000-4000-8000-000000000100',10000,10000,10000,'isolated-race');
\quit
\endif
DO $acl$
BEGIN
 IF has_function_privilege('anon','public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer)','EXECUTE')
 OR has_table_privilege('farm_v2_runtime','public.farm_v2_consumable_ledger','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('farm_v2_runtime','public.farm_v2_consumable_balances','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'FULFILLMENT_ACL_BROADENED'; END IF;
END $acl$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $check$
DECLARE
 buyer uuid:='b1000000-0000-4000-8000-000000000001'; other uuid:='b1000000-0000-4000-8000-000000000002';
 oldfood uuid:='b1000000-0000-4000-8000-000000000010'; oldpiece uuid:='b1000000-0000-4000-8000-000000000011';
 food uuid:='b1000000-0000-4000-8000-000000000020'; spell uuid:='b1000000-0000-4000-8000-000000000021';
 disabled uuid:='b1000000-0000-4000-8000-000000000022'; overflow uuid:='b1000000-0000-4000-8000-000000000023';
 receipt jsonb;
BEGIN
 receipt:=public.farm_v2_terrace_fruit_shop_order(buyer,food,'spirit-beast-food',2);
 IF receipt->>'fulfilled' IS DISTINCT FROM 'true' OR receipt IS DISTINCT FROM
    public.farm_v2_terrace_fruit_shop_order(buyer,food,'spirit-beast-food',2)
 THEN RAISE EXCEPTION 'FULFILLMENT_REPLAY_MISMATCH'; END IF;
 receipt:=public.farm_v2_terrace_fruit_shop_order(buyer,spell,'double-harvest-talisman',1);
 IF receipt->>'fulfilled' IS DISTINCT FROM 'true' OR receipt IS DISTINCT FROM
    public.farm_v2_terrace_fruit_shop_order(buyer,spell,'double-harvest-talisman',1)
 THEN RAISE EXCEPTION 'CONSUMABLE_REPLAY_MISMATCH'; END IF;
 IF public.farm_v2_terrace_fruit_shop_order(buyer,oldpiece,'amethyst-tree',1)->>'piece' IS DISTINCT FROM '01'
 THEN RAISE EXCEPTION 'OLD_OWNERSHIP_REPLAY_CHANGED'; END IF;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,oldfood,'spirit-beast-food',1);
  RAISE EXCEPTION 'OLD_UNDELIVERED_ORDER_REGRANTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_FULFILLMENT_RECONCILIATION_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(buyer,disabled,'random-saint-planter',1);
  RAISE EXCEPTION 'UNAPPROVED_ITEM_FULFILLED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_FULFILLMENT_UNAVAILABLE' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(other,overflow,'spirit-beast-food',1);
  RAISE EXCEPTION 'WAREHOUSE_OVERFLOW_MISSED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_WAREHOUSE_LIMIT' THEN RAISE; END IF;
 END;
END $check$;
RESET SESSION AUTHORIZATION;
DO $check$
BEGIN
 IF (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id='b1000000-0000-4000-8000-000000000001')
  IS DISTINCT FROM '{"workshop":{"petFood":5,"materials":{"蘊靈砂":0,"九霄玉髓":0}},"keep":42}'::jsonb
 OR (SELECT quantity FROM public.farm_v2_consumable_balances
  WHERE user_id='b1000000-0000-4000-8000-000000000001' AND item_id='double_harvest') IS DISTINCT FROM 1
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_type='fruit_shop')<>1
 OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders)<>4
 OR EXISTS(SELECT FROM exact_old_receipts o JOIN public.farm_v2_terrace_fruit_orders n USING(request_id)
   WHERE n.receipt IS DISTINCT FROM o.receipt)
 OR public.farm_v2_terrace_fruit_shop_balance_at('b1000000-0000-4000-8000-000000000002',now())
  IS DISTINCT FROM '{"zhuguo":10000,"putiguo":10000,"zaohuaguo":10000}'::jsonb
 THEN RAISE EXCEPTION 'FULFILLMENT_BALANCE_OR_HISTORY_DRIFT'; END IF;
END $check$;
\echo FRUIT_FORWARD_PG16_PASS
