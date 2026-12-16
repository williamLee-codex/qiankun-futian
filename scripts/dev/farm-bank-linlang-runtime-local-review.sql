-- LOCAL REVIEW CANDIDATE ONLY. No hosted activation or feature flags.
-- Apply with psql -X -v ON_ERROR_STOP=1 in a disposable loopback clone.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $guard$
DECLARE
  wanted record;
BEGIN
  IF current_database() <> 'farm_v2_linlang_acl_qa'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR session_user <> 'postgres' OR current_user <> session_user
    OR current_setting('farm_v2.linlang_acl_review',true) IS DISTINCT FROM 'disposable-loopback-only'
  THEN RAISE EXCEPTION 'FARM_BANK_REVIEW_TARGET_UNATTESTED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='farm_v2_bank'
    AND nspowner='postgres'::regrole)
    OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='farm_v2_runtime'
      AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
  THEN RAISE EXCEPTION 'FARM_BANK_REVIEW_ROLE_UNATTESTED'; END IF;
  FOR wanted IN SELECT * FROM (VALUES
    ('farm_v2_bank.read_balances(uuid)','a78cb738839412035c4c9134c2dbb0fb','sql'),
    ('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)','b7590a9ff7729b4b36c26c2c7002c08f','plpgsql')
  ) AS sig(signature,body_md5,lang)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
        WHERE p.oid=to_regprocedure(wanted.signature) AND p.proowner='postgres'::regrole
        AND p.prokind='f' AND p.prosecdef AND p.prorettype='jsonb'::regtype
        AND p.proconfig=ARRAY['search_path=""'] AND md5(p.prosrc)=wanted.body_md5
        AND l.lanname=wanted.lang)
    THEN RAISE EXCEPTION 'FARM_BANK_REVIEW_FUNCTION_DRIFT: %',wanted.signature; END IF;
  END LOOP;
END $guard$;

REVOKE ALL ON FUNCTION farm_v2_bank.read_balances(uuid),
  farm_v2_bank.post_coin(uuid,text,integer,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION farm_v2_bank.read_balances(uuid),
  farm_v2_bank.post_coin(uuid,text,integer,text,text,text) TO farm_v2_runtime;
-- Only this server role gets schema resolution; no DDL, direct tables or unrelated grants.
GRANT USAGE ON SCHEMA farm_v2_bank TO farm_v2_runtime;

DO $verify$
DECLARE
  sig oid;
  candidate record;
BEGIN
  IF has_schema_privilege('farm_v2_runtime','farm_v2_bank','CREATE') THEN
    RAISE EXCEPTION 'FARM_BANK_RUNTIME_SCHEMA_CREATE';
  END IF;
  FOR sig IN SELECT unnest(ARRAY[
    'farm_v2_bank.read_balances(uuid)'::regprocedure::oid,
    'farm_v2_bank.post_coin(uuid,text,integer,text,text,text)'::regprocedure::oid])
  LOOP
    IF NOT has_function_privilege('farm_v2_runtime',sig,'EXECUTE')
      OR has_function_privilege('farm_v2_runtime',sig,'EXECUTE WITH GRANT OPTION')
      OR has_function_privilege('anon',sig,'EXECUTE')
      OR has_function_privilege('authenticated',sig,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_proc p,
        LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=sig AND a.grantee=0)
    THEN RAISE EXCEPTION 'FARM_BANK_REVIEW_FUNCTION_ACL: %',sig::regprocedure; END IF;
    -- Compare all non-owner principals, including inherited privileges, after granting schema.
    FOR candidate IN SELECT oid,rolname FROM pg_roles WHERE NOT rolsuper AND rolname<>'farm_v2_runtime'
    LOOP
      IF has_schema_privilege(candidate.oid,'farm_v2_bank','USAGE')
         AND has_function_privilege(candidate.oid,sig,'EXECUTE')
      THEN RAISE EXCEPTION 'FARM_BANK_UNEXPECTED_PRINCIPAL: % / %',candidate.rolname,sig::regprocedure; END IF;
    END LOOP;
  END LOOP;
  FOR candidate IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='farm_v2_bank' AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
      AND p.oid NOT IN ('farm_v2_bank.read_balances(uuid)'::regprocedure,
        'farm_v2_bank.post_coin(uuid,text,integer,text,text,text)'::regprocedure)
  LOOP
    IF has_function_privilege('farm_v2_runtime',candidate.oid,'EXECUTE')
    THEN RAISE EXCEPTION 'FARM_BANK_UNRELATED_RUNTIME_ACCESS: %',candidate.oid::regprocedure; END IF;
  END LOOP;
  FOR candidate IN SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='farm_v2_bank' AND c.relkind IN ('r','p','v','m','f')
  LOOP
    IF has_table_privilege('farm_v2_runtime',candidate.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege('farm_v2_runtime',candidate.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    THEN RAISE EXCEPTION 'FARM_BANK_DIRECT_RUNTIME_OBJECT_ACCESS: %',candidate.oid::regclass; END IF;
  END LOOP;
END $verify$;
COMMIT;
