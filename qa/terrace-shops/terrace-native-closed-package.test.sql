-- Only baseline substitutions in this fixture, never in the package.
ALTER TABLE public.farm_v2_consumable_balances DROP CONSTRAINT farm_v2_consumable_balances_item_id_check;
ALTER TABLE public.farm_v2_consumable_balances ADD CONSTRAINT farm_v2_consumable_balances_item_id_v2_check
 CHECK (item_id IN ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade'));
CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY);
-- Closed package testing needs a catalog-compatible identity dependency,
-- never a login, actor grant, or synthetic positive identity.
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) RETURNS uuid
 LANGUAGE sql STABLE AS $qa$ SELECT NULL::uuid $qa$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC;

BEGIN;
\i :native_closed_package
COMMIT;
DO $medal$
DECLARE medal regprocedure:=to_regprocedure('public.farm_v2_read_break_championships_v1(uuid)');
BEGIN
 IF medal IS NULL OR NOT has_function_privilege('farm_v2_runtime',medal,'EXECUTE')
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(role)
   WHERE has_function_privilege(r.role,medal,'EXECUTE'))
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_MEDAL_READER_MISSING_OR_OVERGRANTED'; END IF;
END $medal$;
DO $proof$
DECLARE p constant text:='farm_v2_terrace.apply_grid_action_v1(uuid,uuid,date,integer,text,text,jsonb,text)';
BEGIN
 IF NOT has_function_privilege('farm_v2_runtime',p,'EXECUTE')
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(role)
   WHERE has_function_privilege(r.role,p,'EXECUTE'))
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)','EXECUTE')
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)','EXECUTE')
 OR has_table_privilege('farm_v2_runtime','farm_v2_terrace.sealed_terrain_v1','SELECT')
 OR NOT EXISTS(SELECT FROM pg_constraint p WHERE p.conrelid='public.farm_v2_consumable_balances'::regclass
    AND conname='farm_v2_consumable_balances_item_id_v3_check' AND pg_get_constraintdef(p.oid) LIKE '%farm_tian_gong_t12%')
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_PACKAGE_ISOLATION_REGRESSION'; END IF;
END $proof$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $runtime$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000001'; t constant uuid:='b1000000-0000-4000-8000-000000000012';
 w date; ref text:='7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a';
BEGIN
 SELECT date_trunc('week',((clock_timestamp() AT TIME ZONE 'Asia/Taipei')-interval '5 hours'))::date INTO w;
 IF farm_v2_terrace.apply_grid_action_v1(a,t,w,1,'closed-must-not-spend','tap','{"auto":false,"slot":0}',ref)
    IS DISTINCT FROM '{"status":"unconfirmed"}'::jsonb
 OR farm_v2_terrace.read_grid_boards_v1(a) IS NOT NULL
 OR public.farm_v2_read_break_championships_v1(a) IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_RUNTIME_VISIBLE_WRITE'; END IF;
END $runtime$;
RESET SESSION AUTHORIZATION;
SELECT 'FARM_TERRACE_CLOSED_PREVIEW_SINGLE_TX_PG16_PASS';
