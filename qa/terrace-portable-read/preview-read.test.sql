-- Called after loading the preview installer in the same explicit transaction.
DO $$ BEGIN
 IF farm_v2_terrace_read_preview.read_hud('unknown')->>'status' IS DISTINCT FROM 'closed'
 OR (SELECT enabled FROM farm_v2_terrace_read_preview.release_gate) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'PREVIEW_NOT_CLOSED_BY_DEFAULT'; END IF;
END $$;
INSERT INTO auth.users(id) VALUES ('51000000-0000-4000-8000-000000000001'),('51000000-0000-4000-8000-000000000002');
INSERT INTO core.users(auth_user_id,status) SELECT id,'active' FROM auth.users;
INSERT INTO public.core_wallets(owner_id,status) SELECT id,'active' FROM auth.users;
INSERT INTO public.farm_v2_player_state(user_id) SELECT id::text FROM auth.users;
INSERT INTO farm_v2_terrace_read_preview.board
SELECT id,CASE WHEN local_at<date_trunc('week',local_at)+interval '8 hours' THEN date_trunc('week',local_at)::date-7 ELSE date_trunc('week',local_at)::date END,label,12,664,true
FROM (VALUES ('41000000-0000-4000-8000-000000000001'::uuid,'visible'),('41000000-0000-4000-8000-000000000002'::uuid,'other')) b(id,label)
CROSS JOIN LATERAL (SELECT statement_timestamp() AT TIME ZONE 'Asia/Taipei' local_at) a;
INSERT INTO farm_v2_terrace_read_preview.member
SELECT team_id,week_key,CASE WHEN team_name='visible' THEN '51000000-0000-4000-8000-000000000001'::uuid ELSE '51000000-0000-4000-8000-000000000002'::uuid END,true
FROM farm_v2_terrace_read_preview.board;
INSERT INTO farm_v2_terrace_read_preview.tile
SELECT team_id,week_key,12,i,(i-1)/12,(i-1)%12,i<=12,CASE WHEN i<=41 THEN 120 WHEN i<=84 THEN 250 ELSE 400 END,
 CASE WHEN i=118 THEN 0 WHEN i=120 THEN 37 WHEN i<=41 THEN 120 WHEN i<=84 THEN 250 ELSE 400 END
FROM farm_v2_terrace_read_preview.board CROSS JOIN generate_series(1,120) i;
-- Synthetic test only: temporarily open own read gate within outer ROLLBACK.
UPDATE farm_v2_terrace_read_preview.release_gate SET enabled=true;
SET LOCAL ROLE farm_terrace_664_preview;
DO $$ DECLARE r jsonb; u jsonb; a constant text:='51000000-0000-4000-8000-000000000001';
BEGIN
 r:=farm_v2_terrace_read_preview.read_hud(a);
 u:=farm_v2_terrace_read_preview.read_hud('51000000-0000-4000-8000-000000000002');
 IF r->>'status' IS DISTINCT FROM 'ready'
 OR jsonb_array_length(r->'teams')<>1 OR r#>>'{teams,0,name}' IS DISTINCT FROM 'visible'
 OR jsonb_array_length(u->'teams')<>1 OR u#>>'{teams,0,name}' IS DISTINCT FROM 'other'
 OR jsonb_array_length(r#>'{teams,0,obstacles}')<>120
 OR r#>>'{teams,0,obstacles,119,slot}' IS DISTINCT FROM '120' OR r#>>'{teams,0,obstacles,119,hp}' IS DISTINCT FROM '37'
 OR r#>>'{teams,0,obstacles,0,canHit}' IS DISTINCT FROM 'true'
 OR r#>>'{teams,0,obstacles,106,canHit}' IS DISTINCT FROM 'false'
 OR r#>>'{teams,0,obstacles,117,canHit}' IS DISTINCT FROM 'false'
 OR r#>>'{teams,0,obstacles,118,canHit}' IS DISTINCT FROM 'true'
 OR r#>>'{teams,0,obstacles,119,canHit}' IS DISTINCT FROM 'false'
 OR r#>'{teams,0}' ? 'actor_id'
 OR farm_v2_terrace_read_preview.read_hud('unknown')->>'status' IS DISTINCT FROM 'unverified_identity'
 OR farm_v2_terrace_read_preview.read_hud('51000000-0000-4000-8000-000000000003')->>'status' IS DISTINCT FROM 'unverified_identity'
 THEN RAISE EXCEPTION 'PREVIEW_HUD:%',r; END IF;
 IF has_table_privilege(current_user,'farm_v2_terrace_read_preview.tile','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege(current_user,'farm_v2_terrace_read_preview.release_gate','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege(current_user,'public.farm_v2_resolve_verified_wallet_owner(text)','EXECUTE')
 OR has_function_privilege('anon','farm_v2_terrace_read_preview.read_hud(text)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace_read_preview.read_hud(text)','EXECUTE')
 THEN RAISE EXCEPTION 'PREVIEW_RAW_OR_PUBLIC_GRANT'; END IF;
END $$;
RESET ROLE;
ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_no_writes;
UPDATE farm_v2_terrace_preview_guard.target SET writes_enabled=true;
DO $$ BEGIN
 IF farm_v2_terrace_read_preview.read_hud('51000000-0000-4000-8000-000000000001')->>'status' IS DISTINCT FROM 'closed'
 THEN RAISE EXCEPTION 'PREVIEW_DYNAMIC_GUARD_NOT_CLOSED'; END IF;
 RAISE NOTICE 'PASS 120-cell actor-bound HUD, exact cardinal frontier, unknown actor, no raw access, default-closed and live guard recheck';
END $$;
ROLLBACK;
