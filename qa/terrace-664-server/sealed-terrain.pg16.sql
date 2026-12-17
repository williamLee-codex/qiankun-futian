\set ON_ERROR_STOP on
DO $local$
BEGIN
 IF current_database()<>'farm_terrace_sealed_local'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'ISOLATED_PG16_ONLY'; END IF;
END $local$;
CREATE ROLE farm_v2_runtime NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
\if :{?peak_source}
\ir official-peak-capture-contract.pg16.sql
\if :{?peak_mailbox}
\ir official-peak-mail-claim.pg16.sql
\endif
\quit
\endif
\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\if :{?break_snapshot}
\ir break-week-snapshot.pg16.sql
\quit
\endif
\if :{?primary_tap}
\ir private-primary-tap.pg16.sql
\quit
\endif
\if :{?team_grid}
\ir sealed-team-grid.pg16.sql
\quit
\endif
DO $proof$
BEGIN
 -- Check each candidate against every possible one-square clear in its layer.
 IF EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 t
  JOIN farm_v2_terrace.sealed_terrain_v1 wet ON wet.layer=t.layer
  WHERE farm_v2_terrace.sealed_neighbors_allow_v1(t.layer,t.slot,ARRAY[wet.slot]) IS DISTINCT FROM
    (t.slot<>wet.slot AND (t.water_edge OR
       (t.grid_row=wet.grid_row AND abs(t.grid_col-wet.grid_col)=1) OR
       (t.grid_col=wet.grid_col AND abs(t.grid_row-wet.grid_row)=1))))
 OR EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 t
  WHERE farm_v2_terrace.sealed_neighbors_allow_v1(t.layer,t.slot,'{}'::smallint[]) IS DISTINCT FROM t.water_edge)
 OR farm_v2_terrace.sealed_neighbors_allow_v1(1,0,ARRAY[NULL]::smallint[])
 OR farm_v2_terrace.sealed_neighbors_allow_v1(1,0,ARRAY[16]::smallint[])
 OR farm_v2_terrace.sealed_neighbors_allow_v1(13,0,'{}'::smallint[])
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_GEOMETRY_NEIGHBORS'; END IF;
 IF EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role)
  WHERE has_table_privilege(r.role,'farm_v2_terrace.sealed_terrain_v1','SELECT,INSERT,UPDATE,DELETE')
   OR has_function_privilege(r.role,'farm_v2_terrace.sealed_neighbors_allow_v1(integer,integer,smallint[])','EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_GEOMETRY_PRIVILEGES'; END IF;
END $proof$;
SELECT 'GRID_664_NATIVE_PG16_PASS' result,(SELECT count(*) FROM farm_v2_terrace.sealed_terrain_v1) cells,
 (SELECT sum(initial_barrier) FROM farm_v2_terrace.sealed_terrain_v1) barrier,
 (SELECT count(*) FROM farm_v2_terrace.sealed_terrain_v1 t JOIN farm_v2_terrace.sealed_terrain_v1 w USING(layer)) one_water_cases;
