-- Exact official column types were read from its catalog. Rows below are synthetic.
CREATE SCHEMA farm_v2_rank;
CREATE TABLE farm_v2_rank.merit_control(game_enabled boolean NOT NULL,starts_at timestamptz);
INSERT INTO farm_v2_rank.merit_control VALUES(false,NULL);
CREATE TABLE farm_v2_rank.merit_events(id bigint PRIMARY KEY,member_id uuid NOT NULL,
 request_id text NOT NULL,species smallint,pot_id text,occurred_at timestamptz NOT NULL,
 command jsonb NOT NULL,coins integer NOT NULL,points bigint NOT NULL,aura integer NOT NULL);
\ir ../../deploy/farm-v2-api/migrations/mountain-canonical-state-v1-up.sql
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('d1000000-0000-4000-8000-000000000001','{}','{"workshop":{"pots":[]}}','{}','{}','{}'),
 ('d1000000-0000-4000-8000-000000000002','{}','{"workshop":{"pots":[]}}','{}','{}','{}');
INSERT INTO farm_v2_rank.merit_events VALUES
 (1,'d1000000-0000-4000-8000-000000000001','first-proof',1,'pot-one','2026-12-16 05:01+08','{"kind":"plantMountain"}',0,500,12),
 (2,'d1000000-0000-4000-8000-000000000001','second-proof',1,'pot-two','2026-12-16 05:02+08','{"kind":"plantMountain"}',0,500,12),
 (3,'d1000000-0000-4000-8000-000000000002','competing-donation-history',NULL,NULL,'2026-12-16 05:02+08','{"kind":"donateMerit"}',25,1,0);
INSERT INTO public.farm_v2_merit_donations(user_id,request_id,coins,merit,month,carry,receipt)
VALUES ('d1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000033',60,60,'2026-12-01',0,'{}');
DO $acl$
BEGIN
 IF has_function_privilege('anon','public.farm_v2_mountain_canonical_snapshot(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_mountain_canonical_snapshot(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.farm_v2_mountain_canonical_snapshot(uuid)','EXECUTE')
 OR has_table_privilege('farm_v2_runtime','farm_v2_rank.merit_events','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'CANONICAL_MOUNTAIN_ACL_BROADENED'; END IF;
END $acl$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $read$
DECLARE a constant uuid:='d1000000-0000-4000-8000-000000000001';
 b constant uuid:='d1000000-0000-4000-8000-000000000002';
 s jsonb:=public.farm_v2_mountain_canonical_snapshot(a);
BEGIN
 IF s->>'ownerId' IS DISTINCT FROM a::text
 OR s->'plantOpen' IS DISTINCT FROM 'false'::jsonb
 OR jsonb_array_length(s#>'{snapshot,plantInstances}') IS DISTINCT FROM 2
 OR s#>>'{snapshot,plantInstances,1,consumedPotId}' IS DISTINCT FROM 'pot-two'
 OR s#>>'{snapshot,plantInstances,1,grade}' IS DISTINCT FROM chr(31070)
 OR s#>>'{snapshot,donations,0,coins}' IS DISTINCT FROM '60'
 OR public.farm_v2_mountain_canonical_snapshot(b) IS NOT NULL
 OR public.farm_v2_mountain_canonical_snapshot('d1000000-0000-4000-8000-000000000099') IS NOT NULL
 THEN RAISE EXCEPTION 'CANONICAL_MOUNTAIN_NATIVE_SCOPE_OR_HISTORY'; END IF;
END $read$;
RESET SESSION AUTHORIZATION;
CREATE TABLE public.farm_v2_mountain_plant_instances(id bigint);
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $split$
BEGIN
 IF public.farm_v2_mountain_canonical_snapshot('d1000000-0000-4000-8000-000000000001') IS NOT NULL
 THEN RAISE EXCEPTION 'CANONICAL_MOUNTAIN_CROSS_LEDGER'; END IF;
END $split$;
RESET SESSION AUTHORIZATION;
\echo MOUNTAIN_CANONICAL_SNAPSHOT_PG16_PASS
