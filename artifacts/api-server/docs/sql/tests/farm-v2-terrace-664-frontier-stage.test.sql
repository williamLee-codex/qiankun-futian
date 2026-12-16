\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage' OR inet_server_addr()<>'127.0.0.1'::inet
 THEN RAISE EXCEPTION 'LOCAL_STAGE_ONLY'; END IF;
END$$;
-- For the fixture's 12-column shape, slot 108 is above 120, diagonally touches
-- 119 and is not itself a valid target. 107 is directly left of 108.
UPDATE farm_v2_terrace_read_stage.tile SET hp=0 WHERE team_id='41000000-0000-4000-8000-000000000001' AND layer=12 AND slot=108;
UPDATE farm_v2_terrace_read_stage.board SET layer=13 WHERE team_id='41000000-0000-4000-8000-000000000002';
SET LOCAL ROLE farm_v2_runtime;
DO $proof$
DECLARE a jsonb; b jsonb;
BEGIN
 a:=farm_v2_terrace_read_stage.read_hud('51000000-0000-4000-8000-000000000001')#>'{teams,0}';
 b:=farm_v2_terrace_read_stage.read_hud('51000000-0000-4000-8000-000000000002')#>'{teams,0}';
 ASSERT coalesce(a#>>'{obstacles,119,terrain_targetable}','missing')='true';
 ASSERT coalesce(a#>>'{obstacles,118,terrain_targetable}','missing')='false';
 ASSERT coalesce(a#>>'{obstacles,107,terrain_targetable}','missing')='false';
 ASSERT coalesce(a#>>'{obstacles,106,terrain_targetable}','missing')='true';
 ASSERT a#>>'{terrain_auto_slot}'='96',a#>>'{terrain_auto_slot}';
 ASSERT b->>'buzhou'='true' AND b->'terrain_auto_slot'='null'::jsonb AND jsonb_array_length(b->'obstacles')=0;
 RAISE NOTICE 'PASS native 664 terrain frontier: slot 120, diagonal rejected, cleared excluded, deterministic next slot; Buzhou has no ordinary target';
END $proof$;
ROLLBACK;
