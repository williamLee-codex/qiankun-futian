\set ON_ERROR_STOP on
DO $$BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'TERRACE_TEST_LOCAL_ONLY'; END IF;
 ASSERT farm_v2_terrace_read_stage.read_hud('invalid')->>'status'='closed';
END$$;
BEGIN;
INSERT INTO auth.users(id) VALUES ('51000000-0000-4000-8000-000000000001'),('51000000-0000-4000-8000-000000000002');
INSERT INTO core.users(auth_user_id,status) VALUES ('51000000-0000-4000-8000-000000000001','active'),('51000000-0000-4000-8000-000000000002','active');
INSERT INTO public.core_wallets(owner_id) VALUES ('51000000-0000-4000-8000-000000000001'),('51000000-0000-4000-8000-000000000002');
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('51000000-0000-4000-8000-000000000001','{}','{}','{}','{}','{}'),('51000000-0000-4000-8000-000000000002','{}','{}','{}','{}','{}');
INSERT INTO farm_v2_terrace_read_stage.board
SELECT id,date_trunc('week',(statement_timestamp() AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date,label,12,664,true
FROM (VALUES ('41000000-0000-4000-8000-000000000001'::uuid,'visible'),('41000000-0000-4000-8000-000000000002'::uuid,'other')) b(id,label);
INSERT INTO farm_v2_terrace_read_stage.member
SELECT team_id,week_key,CASE WHEN team_name='visible' THEN '51000000-0000-4000-8000-000000000001'::uuid ELSE '51000000-0000-4000-8000-000000000002'::uuid END,true
FROM farm_v2_terrace_read_stage.board;
INSERT INTO farm_v2_terrace_read_stage.tile
SELECT team_id,week_key,12,i,(i-1)/12,(i-1)%12,i<=12,CASE WHEN i<=41 THEN 120 WHEN i<=84 THEN 250 ELSE 400 END,
 CASE WHEN i=120 THEN 37 WHEN i<=41 THEN 120 WHEN i<=84 THEN 250 ELSE 400 END
FROM farm_v2_terrace_read_stage.board CROSS JOIN generate_series(1,120) i;
UPDATE farm_v2_terrace_read_stage.release_gate SET enabled=true WHERE singleton;
COMMIT;
BEGIN READ ONLY;
SET LOCAL ROLE farm_v2_runtime;
DO $$
DECLARE r jsonb; other jsonb;
BEGIN
 r:=farm_v2_terrace_read_stage.read_hud('51000000-0000-4000-8000-000000000001');
 other:=farm_v2_terrace_read_stage.read_hud('51000000-0000-4000-8000-000000000002');
 ASSERT r->>'status'='ready',r::text;
 ASSERT jsonb_array_length(r->'teams')=1 AND r#>>'{teams,0,name}'='visible';
 ASSERT jsonb_array_length(other->'teams')=1 AND other#>>'{teams,0,name}'='other';
 ASSERT jsonb_array_length(r#>'{teams,0,obstacles}')=120;
 ASSERT r#>>'{teams,0,obstacles,119,slot}'='120' AND r#>>'{teams,0,obstacles,119,hp}'='37';
 ASSERT NOT (r#>'{teams,0}' ? 'actor_id');
 ASSERT farm_v2_terrace_read_stage.read_hud('invalid')->>'status'='unverified_identity';
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace_read_stage.tile','SELECT,INSERT,UPDATE,DELETE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_terrace_read_stage.read_hud(text)','EXECUTE');
 RAISE NOTICE 'PASS private actor-bound native 120-slot 664 read, genuinely read-only SQL transaction, no cross-team/private disclosure';
END$$;
ROLLBACK;
