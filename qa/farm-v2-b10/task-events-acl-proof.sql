DO $b10_acl$
DECLARE
  client_role name;
  signature regprocedure;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='farm_v2_runtime'
                AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'B10_RESTRICTED_RUNTIME_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.farm_v2_task_events'::regclass AND relrowsecurity)
    OR NOT has_table_privilege('farm_v2_runtime','public.farm_v2_task_events','SELECT')
    OR NOT has_table_privilege('farm_v2_runtime','public.farm_v2_task_events','INSERT')
    OR has_table_privilege('farm_v2_runtime','public.farm_v2_task_events','UPDATE,DELETE,TRUNCATE')
    OR (SELECT count(*) FROM pg_policy WHERE polrelid='public.farm_v2_task_events'::regclass
          AND polcmd IN ('r','a') AND polroles=ARRAY['farm_v2_runtime'::regrole::oid]) <> 2
 THEN RAISE EXCEPTION 'B10_TASK_TABLE_ACL_MISMATCH'; END IF;
 FOR signature IN SELECT unnest(ARRAY[
  'public.farm_v2_task_event_record(uuid,uuid,text,integer,timestamptz)'::regprocedure,
  'public.farm_v2_task_event_counts(uuid,timestamptz,timestamptz)'::regprocedure,
  'public.farm_v2_task_events_backfill(jsonb)'::regprocedure
 ]) LOOP
   IF NOT has_function_privilege('farm_v2_runtime',signature,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                 WHERE p.oid=signature AND a.grantee=0 AND a.privilege_type='EXECUTE')
   THEN RAISE EXCEPTION 'B10_TASK_FUNCTION_ACL_MISMATCH'; END IF;
   FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
     IF has_function_privilege(client_role,signature,'EXECUTE')
        OR has_table_privilege(client_role,'public.farm_v2_task_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     THEN RAISE EXCEPTION 'B10_TASK_CLIENT_ACL_MISMATCH'; END IF;
   END LOOP;
 END LOOP;
END $b10_acl$;
