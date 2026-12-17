\set ON_ERROR_STOP on
DO $guard$
BEGIN
 IF current_database()<>'farm_mountain_forward_pg16'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'ISOLATED_PG16_ONLY'; END IF;
END $guard$;
CREATE ROLE farm_v2_runtime NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\ir ../../lib/db/migrations/0017_farm_v2_merit.sql
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO anon,authenticated,service_role;
\ir canonical-snapshot.test.sql
