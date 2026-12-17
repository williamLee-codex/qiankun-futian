-- Install the closed native foundation only. All player operations remain disabled.
-- The commerce window was applied in the published commerce bundle; never rerun it.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
SELECT pg_advisory_xact_lock(hashtextextended('imperial-compass-production-migrations',0));
DO $preflight$
BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::int/10000<>17
 OR (SELECT max(version) FROM supabase_migrations.schema_migrations) IS DISTINCT FROM '20261217225524'
 OR (SELECT count(*) FROM (VALUES
  ('20261217115432','farm_v2_merit_forward_0017_0022','dd2b9a0ff86a6ada4f73df38e948928d8bfc30fa41541312337d6d88d2853813'),
  ('20261217215352','farm_v2_terrace_commerce_forward_approved','08c7037f1b1797b6c27a05d810c06a1efc63a94d535c96629a10a9ff54a47cf1'),
  ('20261217225524','farm_v2_mountain_canonical_read_only','eb8c5e8b53ad8da32c8fc8ee1422b94d17fe04eefecbcb1ef4ac63d1e982ffe3')
 ) AS expected(version,name,digest) JOIN supabase_migrations.schema_migrations installed USING(version,name)
    WHERE array_length(installed.statements,1)=1
      AND encode(sha256(convert_to(installed.statements[1],'UTF8')),'hex')=expected.digest)<>3
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname IN
    ('farm_v2_terrace','farm_v2_terrace_sealed_private','terrace_chest','farm_v2_terrace_chest_delivery'))
 OR to_regclass('public.core_wallets') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regclass('public.farm_v2_terrace_treasure_ownership') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_grants') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_orders') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('public.farm_v2_consumable_balances')
    AND conname='farm_v2_consumable_balances_item_id_v2_check' AND convalidated)
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_PRODUCTION_BASELINE_CHANGED'; END IF;
END $preflight$;
