-- Forward-only candidate; not registered for release.
BEGIN;
DO $guard$
DECLARE
  f oid;
  r name;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='farm_v2_runtime') THEN
    RAISE EXCEPTION 'TREASURE_RUNTIME_ROLE_MISSING';
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'public.farm_v2_terrace_treasure_snapshot(uuid)'::regprocedure::oid,
    'public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text)'::regprocedure::oid
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p
        WHERE p.oid=f AND NOT p.prosecdef AND 'search_path=""'=ANY(p.proconfig)
          AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='public.farm_v2_terrace_treasure_edits'::regclass)
          AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='public.farm_v2_terrace_treasure_ownership'::regclass)) THEN
      RAISE EXCEPTION 'TREASURE_FUNCTION_AUTHORITY_DRIFT';
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f::regprocedure);
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role']::name[] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', f::regprocedure, r);
        IF has_function_privilege(r,f,'EXECUTE') THEN
          RAISE EXCEPTION 'TREASURE_EXTERNAL_AUTHORITY_DRIFT: %',r;
        END IF;
      END IF;
    END LOOP;
    IF NOT has_function_privilege('farm_v2_runtime',f,'EXECUTE') THEN
      RAISE EXCEPTION 'TREASURE_RUNTIME_EXECUTE_GRANT_MISSING';
    END IF;
  END LOOP;
END $guard$;
COMMIT;