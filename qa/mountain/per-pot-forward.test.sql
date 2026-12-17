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
\if :{?canonical_only}
\ir canonical-snapshot.test.sql
\quit
\endif
\ir ../../lib/db/migrations/0024_farm_v2_mountain_plant_instances.sql
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('d1000000-0000-4000-8000-000000000001','{}',
  '{"workshop":{"pots":[{"id":"shown","species":1,"grade":"神","displayed":true,"acquiredAt":1},{"id":"other-divine","species":2,"grade":"神","displayed":false,"acquiredAt":2},{"id":"later","species":1,"grade":"神","displayed":false,"acquiredAt":4},{"id":"earlier","species":1,"grade":"神","displayed":false,"acquiredAt":3},{"id":"lower","species":1,"grade":"仙","displayed":false,"acquiredAt":5}],"petFood":3},"seeds":8}','{}','{}','{}'),
 ('d1000000-0000-4000-8000-000000000002','{}','{"workshop":{"pots":[]}}','{}','{}','{}');
INSERT INTO public.farm_v2_merit_mountains(user_id,species) VALUES ('d1000000-0000-4000-8000-000000000002',1);
INSERT INTO public.farm_v2_merit_donations(user_id,request_id,coins,merit,month,carry,receipt)
 VALUES ('d1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000030',60,60,'2026-12-01',0,'{}');
DO $acl$
BEGIN
 IF has_function_privilege('anon','public.farm_v2_mountain_plant_instance(uuid,uuid,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_mountain_instance_snapshot(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.farm_v2_mountain_instance_snapshot(uuid)','EXECUTE')
 OR has_table_privilege('anon','public.farm_v2_mountain_plant_instances','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','public.farm_v2_mountain_plant_instances','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('service_role','public.farm_v2_mountain_plant_instances','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('farm_v2_runtime','public.farm_v2_mountain_plant_instances','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'MOUNTAIN_ACL_TOO_BROAD'; END IF;
END $acl$;
\if :{?acl_only}
\echo MOUNTAIN_DEFAULT_ACL_PG16_PASS
\quit
\endif
\if :{?rollback_only}
CREATE FUNCTION public.mountain_fixture_abort() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'MOUNTAIN_FIXTURE_FORCED_UPDATE_FAILURE'; END $$;
CREATE TRIGGER mountain_fixture_abort BEFORE UPDATE ON public.farm_v2_player_state
 FOR EACH ROW EXECUTE FUNCTION public.mountain_fixture_abort();
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $test$
BEGIN
 BEGIN
  PERFORM public.farm_v2_mountain_plant_instance('d1000000-0000-4000-8000-000000000001',
    'd1000000-0000-4000-8000-000000000010',1);
  RAISE EXCEPTION 'MOUNTAIN_MISSED_FORCED_UPDATE_FAILURE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MOUNTAIN_FIXTURE_FORCED_UPDATE_FAILURE' THEN RAISE; END IF;
 END;
END $test$;
RESET SESSION AUTHORIZATION;
DO $test$
BEGIN
 IF EXISTS(SELECT FROM public.farm_v2_mountain_plant_instances)
  OR (SELECT jsonb_array_length(warehouse_state #> '{workshop,pots}') FROM public.farm_v2_player_state
     WHERE user_id='d1000000-0000-4000-8000-000000000001')<>5
  OR (SELECT count(*) FROM public.farm_v2_merit_donations)<>1
 THEN RAISE EXCEPTION 'MOUNTAIN_FAILURE_LEFT_A_LEDGER_OR_DEBIT'; END IF;
END $test$;
\echo MOUNTAIN_FORWARD_ROLLBACK_PG16_PASS
\quit
\endif
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $test$
DECLARE
 actor uuid:='d1000000-0000-4000-8000-000000000001'; legacy uuid:='d1000000-0000-4000-8000-000000000002';
 a uuid:='d1000000-0000-4000-8000-000000000010'; b uuid:='d1000000-0000-4000-8000-000000000011';
 c uuid:='d1000000-0000-4000-8000-000000000012'; r jsonb; s jsonb;
BEGIN
 IF public.farm_v2_mountain_instance_snapshot(legacy) IS NOT NULL THEN RAISE EXCEPTION 'LEGACY_HISTORY_INFERRED'; END IF;
 r:=public.farm_v2_mountain_plant_instance(actor,a,1);
 IF r->>'merit'<>'500' OR r->>'permanentAura'<>'12'
 OR public.farm_v2_mountain_plant_instance(actor,a,1) IS DISTINCT FROM r THEN RAISE EXCEPTION 'MOUNTAIN_REPLAY_MISMATCH'; END IF;
 BEGIN
  PERFORM public.farm_v2_mountain_plant_instance(actor,a,2);
  RAISE EXCEPTION 'CHANGED_REQUEST_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MOUNTAIN_REQUEST_CONFLICT' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.farm_v2_mountain_plant_instance(actor,c,2);
  RAISE EXCEPTION 'MISSING_DISPLAY_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MOUNTAIN_DISPLAY_REQUIRED' THEN RAISE; END IF;
 END;
 PERFORM public.farm_v2_mountain_plant_instance(actor,b,1);
 BEGIN
  PERFORM public.farm_v2_mountain_plant_instance(actor,c,1);
  RAISE EXCEPTION 'LAST_DISPLAY_WAS_CONSUMED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MOUNTAIN_SECOND_POT_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.farm_v2_mountain_plant_instance(legacy,c,1);
  RAISE EXCEPTION 'LEGACY_HISTORY_WAS_REWRITTEN';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MOUNTAIN_HISTORY_INCOMPLETE' THEN RAISE; END IF;
 END;
 s:=public.farm_v2_mountain_instance_snapshot(actor);
 IF jsonb_array_length(s #> '{snapshot,plantInstances}')<>2
 OR s #>> '{snapshot,plantInstances,0,consumedPotId}'<>'earlier'
 OR s #>> '{snapshot,plantInstances,1,consumedPotId}'<>'later'
 OR s #>> '{snapshot,donations,0,merit}'<>'60'
 THEN RAISE EXCEPTION 'MOUNTAIN_VERIFIED_SNAPSHOT_INCOMPLETE'; END IF;
END $test$;
RESET SESSION AUTHORIZATION;
DO $test$
BEGIN
 IF (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id='d1000000-0000-4000-8000-000000000001')
  IS DISTINCT FROM '{"workshop":{"pots":[{"id":"shown","species":1,"grade":"神","displayed":true,"acquiredAt":1},
         {"id":"other-divine","species":2,"grade":"神","displayed":false,"acquiredAt":2},
         {"id":"lower","species":1,"grade":"仙","displayed":false,"acquiredAt":5}],"petFood":3},"seeds":8}'::jsonb
 OR (SELECT count(*) FROM public.farm_v2_mountain_plant_instances)<>2
 OR (SELECT count(*) FROM public.farm_v2_merit_donations)<>1
 OR (SELECT count(*) FROM public.farm_v2_merit_mountains)<>1
 THEN RAISE EXCEPTION 'MOUNTAIN_ASSET_OR_HISTORY_DRIFT'; END IF;
END $test$;
\echo MOUNTAIN_PER_POT_FORWARD_PG16_PASS
