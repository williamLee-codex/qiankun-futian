-- Disposable HTTP-fixture metadata bridge only. No raw target table grants.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'neondb' OR session_user<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_portable_http_fixture',true) IS DISTINCT FROM 'isolated'
 OR to_regprocedure('farm_v2_terrace_read_preview.read_hud(text)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_PORTABLE_HTTP_FIXTURE_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_portable_http_fixture;
REVOKE ALL ON SCHEMA terrace_portable_http_fixture FROM PUBLIC,anon,authenticated;
CREATE FUNCTION terrace_portable_http_fixture.attest(p_project text,p_branch text,p_build text,p_md5 text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT current_database()='neondb' AND inet_server_addr()='127.0.0.1'::inet
   AND session_user='farm_terrace_664_preview'
   AND p_project='cool-heart-51218275' AND p_branch='br-billowing-star-bi0jjh9p'
   AND p_build ~ '^[0-9a-f]{40}$' AND p_build<>'37973daf6ea43e505b72725ee5b2613dad0ce805'
   AND (SELECT count(*) FROM farm_v2_terrace_preview_guard.target)=1
   AND EXISTS(SELECT FROM farm_v2_terrace_preview_guard.target t
     JOIN farm_v2_terrace_read_preview.release_gate g ON g.singleton AND g.expected_build_sha=t.build_sha
     WHERE t.singleton AND t.project_id=p_project AND t.branch_id=p_branch AND t.build_sha=p_build
       AND NOT t.writes_enabled AND t.grid_count=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120]::smallint[])
   AND EXISTS(SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=session_user
     AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication))
   AND EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace_read_preview.read_hud(text)')
     AND p.prokind='f' AND p.prosecdef AND p.provolatile='s' AND 'search_path=""'=ANY(p.proconfig)
     AND p.prorettype='jsonb'::regtype AND NOT p.proretset AND md5(replace(p.prosrc,E'\r\n',E'\n'))=p_md5
     AND has_function_privilege(session_user,p.oid,'EXECUTE')
     AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
     AND NOT EXISTS(SELECT FROM pg_catalog.pg_roles b WHERE b.rolname IN ('anon','authenticated')
       AND has_function_privilege(b.oid,p.oid,'EXECUTE')))
   AND NOT EXISTS(SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname IN ('farm_v2_terrace_read_preview','farm_v2_terrace_preview_guard') AND c.relkind IN ('r','p')
       AND (has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
$body$;
REVOKE ALL ON FUNCTION terrace_portable_http_fixture.attest(text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA terrace_portable_http_fixture TO farm_terrace_664_preview;
GRANT EXECUTE ON FUNCTION terrace_portable_http_fixture.attest(text,text,text,text) TO farm_terrace_664_preview;
COMMIT;
