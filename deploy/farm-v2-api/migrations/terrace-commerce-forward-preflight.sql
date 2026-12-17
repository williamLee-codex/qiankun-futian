-- Forward-only commerce release. Re-attest immediately before any promotion.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
SELECT pg_advisory_xact_lock(hashtextextended('imperial-compass-production-migrations',0));
DO $commerce$
BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::int/10000<>17
 OR (SELECT max(version) FROM supabase_migrations.schema_migrations) IS DISTINCT FROM '20261217115432'
 OR (SELECT count(*) FROM (VALUES
  ('20261017002001','farm_v2_authority_reconciliation','691ae6ed4078f4795ce7937b0d4cdbe0f545951fb6522de67befb326410e9da6'),
  ('20261017002002','farm_v2_game_baseline','631dd9e4561bbd9cfe592f51be1996e544c7b1a45fe35e88e02656a3fa036c2f'),
  ('20261217115432','farm_v2_merit_forward_0017_0022','dd2b9a0ff86a6ada4f73df38e948928d8bfc30fa41541312337d6d88d2853813')
 ) AS e(version,name,digest) JOIN supabase_migrations.schema_migrations m USING(version,name)
 WHERE array_length(m.statements,1)=1 AND encode(sha256(convert_to(m.statements[1],'UTF8')),'hex')=e.digest)<>3
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname ~ '^farm_v2_terrace_(fruit|treasure)')
 OR EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^farm_v2_terrace_(fruit|treasure)')
 OR EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE name ~ '^farm_v2_terrace_(fruit|treasure|commerce)')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 OR (SELECT count(*) FROM (VALUES
  ('public.farm_v2_player_state','user_id','text'),
  ('public.farm_v2_player_state','warehouse_state','jsonb'),
  ('public.farm_v2_consumable_balances','user_id','text'),
  ('public.farm_v2_consumable_balances','quantity','integer'),
  ('public.farm_v2_consumable_ledger','source_key','text'),
  ('public.farm_v2_consumable_ledger','user_id','text')
 ) k(relname,col,ftype) JOIN pg_attribute a ON a.attrelid=to_regclass(k.relname) AND a.attname=k.col
 WHERE a.attnum>0 AND NOT a.attisdropped AND pg_catalog.format_type(a.atttypid,a.atttypmod)=k.ftype)<>6
 THEN RAISE EXCEPTION 'FARM_TERRACE_COMMERCE_FORWARD_BASELINE_CHANGED'; END IF;
END $commerce$;
