\set buyer 'b1000000-0000-4000-8000-000000000345'
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES (:'buyer','{}','{"workshop":{"petFood":2}}','{}','{}','{}');
INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
VALUES (:'buyer',10000,10000,10000,'isolated-package');
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $smoke$
DECLARE
 a constant uuid:='b1000000-0000-4000-8000-000000000345';
 food_id constant uuid:='b1000000-0000-4000-8000-000000000346';
 piece_id constant uuid:='b1000000-0000-4000-8000-000000000347';
 f jsonb; p jsonb;
BEGIN
 f:=public.farm_v2_terrace_fruit_shop_order(a,food_id,'spirit-beast-food',1);
 p:=public.farm_v2_terrace_fruit_shop_order(a,piece_id,'amethyst-tree',1);
 IF f->>'fulfilled' IS DISTINCT FROM 'true' OR p->>'piece' IS DISTINCT FROM '01'
 OR public.farm_v2_terrace_treasure_snapshot(a)->'owned' IS DISTINCT FROM '["01"]'::jsonb
 OR public.farm_v2_terrace_fruit_shop_order(a,piece_id,'amethyst-tree',1) IS DISTINCT FROM p
 THEN RAISE EXCEPTION 'COMMERCE_PACKAGE_RUNTIME_SMOKE'; END IF;
END $smoke$;
RESET SESSION AUTHORIZATION;
DO $settle$
BEGIN
 IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders)<>2
 OR (SELECT warehouse_state #>> '{workshop,petFood}' FROM public.farm_v2_player_state
     WHERE user_id='b1000000-0000-4000-8000-000000000345') IS DISTINCT FROM '3'
 THEN RAISE EXCEPTION 'COMMERCE_PACKAGE_DATA_SMOKE'; END IF;
END $settle$;
\echo FARM_TERRACE_COMMERCE_FORWARD_PACKAGE_PASS
