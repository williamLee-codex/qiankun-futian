\set ON_ERROR_STOP on
DO $$
BEGIN
 IF current_database()<>'farm_contract_pg16' OR inet_server_addr()<>'127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $$;
CREATE ROLE farm_v2_runtime NOLOGIN NOBYPASSRLS;
CREATE ROLE anon NOLOGIN NOBYPASSRLS;
CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
CREATE ROLE service_role NOLOGIN NOBYPASSRLS;
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir treasure-replay.review.sql
GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_treasure_snapshot(uuid) TO anon,authenticated,service_role;
\if :{?candidate}
\ir treasure-execute-acl.review.sql
\endif
BEGIN;
DO $$
DECLARE r name; f oid;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role']::name[] LOOP
  FOREACH f IN ARRAY ARRAY[
    'public.farm_v2_terrace_treasure_snapshot(uuid)'::regprocedure::oid,
    'public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text)'::regprocedure::oid
  ] LOOP
   IF has_function_privilege(r,f,'EXECUTE') THEN RAISE EXCEPTION 'TREASURE_UNAUTHORIZED_EXECUTE'; END IF;
   IF NOT has_function_privilege('farm_v2_runtime',f,'EXECUTE') THEN RAISE EXCEPTION 'TREASURE_RUNTIME_GRANT_LOST'; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid IN ('public.farm_v2_terrace_treasure_edits'::regclass,'public.farm_v2_terrace_treasure_ownership'::regclass) AND NOT relrowsecurity)
 THEN RAISE EXCEPTION 'TREASURE_RLS_DISABLED'; END IF;
END $$;
INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece)
  VALUES('9dee1880-b830-407e-8f88-d9841766a20a','01');
SET LOCAL ROLE farm_v2_runtime;
DO $$
DECLARE actor uuid := '9dee1880-b830-407e-8f88-d9841766a20a';
BEGIN
 IF public.farm_v2_terrace_treasure_snapshot(actor)->'owned' IS DISTINCT FROM '[]'::jsonb
 THEN RAISE EXCEPTION 'TREASURE_RUNTIME_RLS_EXPOSED_OWNERSHIP'; END IF;
 BEGIN
  PERFORM public.farm_v2_terrace_treasure_display_edit(actor,'74fe710c-2632-458a-b3c1-df55ef2860e2',1,NULL);
  RAISE EXCEPTION 'TREASURE_RUNTIME_RLS_ALLOWED_WRITE';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM NOT LIKE '%row-level security%' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.farm_v2_terrace_treasure_snapshot('9dee1880-b830-407e-8f88-d9841766a20a');
  RAISE EXCEPTION 'TREASURE_UNAUTHORIZED_EXECUTE';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
ROLLBACK;
\echo FARM_TREASURE_ACL_PASS_PUBLIC_DENIED_RUNTIME_RLS_PRESERVED