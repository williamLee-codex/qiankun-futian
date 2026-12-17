-- Only included after the loopback/schema/version checks of the local runner.
BEGIN;
\ir official-earth-upgrade.fixture.sql
-- Upstream identity resolution is represented by one synthetic owner's
-- allowlisted wallet key. The delivered item's actual consumer is unchanged.
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user text)
RETURNS text LANGUAGE sql STABLE AS $qa$
 SELECT CASE WHEN p_user='b1000000-0000-4000-8000-000000000130' THEN 'earth-fixture-wallet' ELSE NULL END;
$qa$;
REVOKE ALL ON SCHEMA farm_v2_rewards FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_rewards.upgrade_planter_pot(text,text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA farm_v2_rewards TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.upgrade_planter_pot(text,text,text,text) TO farm_v2_runtime;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('b1000000-0000-4000-8000-000000000130','{}',
  jsonb_build_object('workshop',jsonb_build_object('pots',jsonb_build_array(
    jsonb_build_object('id','earth-fixture-pot','species',4,'grade',U&'\5730','displayed',true)))), '{}','{}','{}');
INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
VALUES('b1000000-0000-4000-8000-000000000130',400,200,10,'isolated-earth-upgrade');
INSERT INTO public.farm_v2_mutation(user_id,request_id,action)
VALUES('b1000000-0000-4000-8000-000000000130','earth-fixture-use','WORKSHOP:earth_upgrade:earth-fixture-pot');
DO $pin$
BEGIN
 IF NOT public.farm_v2_terrace_fruit_earth_ready_v1()
 OR has_function_privilege('authenticated','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'EARTH_NATIVE_CONSUMER_BASELINE_MISMATCH: hash=%, auth=%, constraint=%', encode(sha256(convert_to(pg_get_functiondef('farm_v2_rewards.upgrade_planter_pot(text,text,text,text)'::regprocedure),'UTF8')),'hex'), has_function_privilege('authenticated','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE'), (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='farm_v2_consumable_balances_item_id_v2_check'); END IF;
END $pin$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $qa$
DECLARE a constant text:='b1000000-0000-4000-8000-000000000130'; i constant uuid:='b1000000-0000-4000-8000-000000000131';
 r jsonb; upgraded jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.farm_v2_terrace_fruit_shop_view(a::uuid)->'catalog') x
 WHERE x->>'sku'='earth-upgrade-talisman' AND x->>'remaining'='2')
 THEN RAISE EXCEPTION 'EXACT_NATIVE_EARTH_NOT_SELLABLE'; END IF;
 r:=public.farm_v2_terrace_fruit_shop_order(a::uuid,i,'earth-upgrade-talisman',1);
 IF r #>> '{delivery,item}' IS DISTINCT FROM 'earth_upgrade'
 OR r #>> '{delivery,quantity}' IS DISTINCT FROM '1'
 OR r->'cost' IS DISTINCT FROM '{"zhu":200,"bodhi":100,"creation":0}'::jsonb
 OR r IS DISTINCT FROM public.farm_v2_terrace_fruit_shop_order(a::uuid,i,'earth-upgrade-talisman',1)
 THEN RAISE EXCEPTION 'EARTH_VOUCHER_WRONG_RECEIPT_OR_REPLAY'; END IF;
 upgraded:=farm_v2_rewards.upgrade_planter_pot(a,'earth-fixture-use','earth-fixture-pot','earth_upgrade');
 IF upgraded->>'toGrade' IS DISTINCT FROM U&'\5929' OR upgraded->>'species' IS DISTINCT FROM '4'
 THEN RAISE EXCEPTION 'EARTH_VOUCHER_NOT_CONSUMABLE_BY_OFFICIAL_NATIVE'; END IF;
END $qa$;
RESET SESSION AUTHORIZATION;
DO $assets$
DECLARE a constant text:='b1000000-0000-4000-8000-000000000130'; s jsonb;
BEGIN
 SELECT warehouse_state #> '{workshop,pots,0}' INTO s FROM public.farm_v2_player_state WHERE user_id=a;
 IF s->>'grade' IS DISTINCT FROM U&'\5929' OR s->>'displayed' IS DISTINCT FROM 'true'
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a AND item_id='earth_upgrade') IS DISTINCT FROM 0
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a AND item_id='earth_upgrade'
   AND (source_type,quantity) IN(('fruit_shop',1),('earth_pot_upgrade',-1)))<>2
 OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=a::uuid)<>1
 THEN RAISE EXCEPTION 'EARTH_VOUCHER_ASSET_DRIFT'; END IF;
END $assets$;
ALTER FUNCTION farm_v2_rewards.upgrade_planter_pot(text,text,text,text) STABLE;
DO $pin$
BEGIN
 IF public.farm_v2_terrace_fruit_earth_ready_v1()
 THEN RAISE EXCEPTION 'EARTH_NATIVE_CONSUMER_DRIFT_ACCEPTED'; END IF;
END $pin$;
ROLLBACK;
SELECT 'FARM_FRUIT_EARTH_DELIVERY_AND_EXACT_NATIVE_UPGRADE_PG16_PASS';
