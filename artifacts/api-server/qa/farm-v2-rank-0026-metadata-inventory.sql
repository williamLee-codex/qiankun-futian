-- psql -X -v ON_ERROR_STOP=1 -v approved_endpoint_host=... -v approved_database=...
-- This script must be launched with the pinned, provider-verified project/branch
-- direct endpoint and TLS verify-full. No DSN is accepted/reprinted by this script.
-- HOST must come from a connection established by libpq, not a -v override.
\set ON_ERROR_STOP on
\if :{?approved_endpoint_host}
\else
  \echo Missing independently approved endpoint hostname.
  \quit 3
\endif
\if :{?approved_database}
\else
  \echo Missing independently approved database name.
  \quit 3
\endif

BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='5s';

SELECT (
   current_setting('transaction_read_only')='on'
   AND :'HOST'=:'approved_endpoint_host'
   AND :'HOST' !~ ','
   AND :'HOST'<>''
   AND current_database()=:'approved_database'
   AND current_user='farm_v2_runtime'
   AND session_user=current_user
   AND EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND NOT rolsuper AND NOT rolbypassrls)
   AND EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
) AS scope_ok \gset
\if :scope_ok
\else
   ROLLBACK;
   \echo Rank 0026 database/endpoint/runtime scope was not attested.
   \quit 4
\endif

WITH expected(signature) AS (VALUES
   ('public.farm_v2_rank_read_board(uuid,text,text,text)'),
   ('public.farm_v2_rank_read_peak(uuid,text,bigint)')
)
SELECT e.signature,
       p.oid IS NOT NULL AS installed,
       coalesce(p.provolatile='s' AND p.prosecdef AND 'search_path=pg_catalog'=ANY(p.proconfig),false) AS compiled_guard,
       coalesce(has_function_privilege(current_user,p.oid,'EXECUTE'),false) AS runtime_execute,
       coalesce((SELECT bool_and(to_regrole(who) IS NOT NULL AND NOT has_function_privilege(to_regrole(who)::oid,p.oid,'EXECUTE'))
        FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(who)),false) AS deny_unprivileged,
       NOT coalesce(has_schema_privilege(current_user,to_regnamespace('farm_v2_rank'),'USAGE'),true) AS private_schema_unusable,
       encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') AS definition_sha256
FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
ORDER BY e.signature;
ROLLBACK;
