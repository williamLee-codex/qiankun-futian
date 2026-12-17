-- Read-only preflight for the reviewed 0017 + hardened 0022 pair.
-- This does not reconcile or write the canonical migration journal.
BEGIN READ ONLY;
WITH expected(version,name,sha) AS (
 VALUES
 ('20261017002001','farm_v2_authority_reconciliation','691ae6ed4078f4795ce7937b0d4cdbe0f545951fb6522de67befb326410e9da6'),
 ('20261017002002','farm_v2_game_baseline','631dd9e4561bbd9cfe592f51be1996e544c7b1a45fe35e88e02656a3fa036c2f'),
 ('20261017002003','farm_v2_recovery_observation','280dd47e58c49fddc5476db0ae2bf82484fae16e09af70a644903a05bad41a21'),
 ('20261112000132','farm_v2_local_coin_bank','645306558c2dfd7f58665ec23dd96ba0145c7233ef30de02242c007d73949052')
), historical AS (
 SELECT count(*) FILTER (WHERE m.name=e.name AND array_length(m.statements,1)=1 AND
   encode(sha256(convert_to(m.statements[1],'UTF8')),'hex')=e.sha) AS exact
 FROM expected e LEFT JOIN supabase_migrations.schema_migrations m USING(version)
)
SELECT (SELECT exact=4 FROM historical) historical_entries_match,
 (SELECT max(version) FROM supabase_migrations.schema_migrations) journal_highwater,
 NOT EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE name IN ('farm_v2_merit','farm_v2_merit_wallet_debit')) unregistered_pair_names,
 NOT EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE version >= '20261215000103') original_pair_forward_order,
 NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('farm_v2_merit_donations','farm_v2_merit_mountains')) new_merit_tables_absent,
 EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)') AND
     encode(sha256(convert_to(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')),'UTF8')),'hex') =
     '9e0e97b9350052cd06c5eb96aa44b5ed9d71b787b0571bd6a5fd96e71d930e98'
     AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres') exact_live_bank;
ROLLBACK;
