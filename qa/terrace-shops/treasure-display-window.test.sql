\ir ../../lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql
INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at) VALUES
('b1000000-0000-4000-8000-000000000200','01','2026-12-01 08:00+08'),
('b1000000-0000-4000-8000-000000000200','02','2026-12-14 08:01+08'),
('b1000000-0000-4000-8000-000000000200','03','2026-12-14 08:01+08');
DO $display$
DECLARE
 a constant uuid:='b1000000-0000-4000-8000-000000000200';
 r uuid; first_receipt jsonb; step record;
BEGIN
 FOR step IN SELECT * FROM (VALUES
  (1,1,'01','2026-12-14 04:59:59+08','FARM_TREASURE_LOCKED'),
  (2,1,'01','2026-12-14 05:00:00+08',NULL),
  (3,1,NULL,'2026-12-14 07:59:59+08',NULL),
  (4,1,'01','2026-12-14 08:00:00+08','FARM_TREASURE_LOCKED'),
  (5,1,'02','2026-12-14 08:01:00+08',NULL),
  (6,1,'03','2026-12-14 08:01:01+08','FARM_TREASURE_LOCKED'),
  (7,2,'02','2026-12-14 08:01:02+08','FARM_TREASURE_PIECE_IN_USE'),
  (8,2,'03','2026-12-14 08:01:03+08',NULL),
  (9,2,NULL,'2026-12-14 09:00:00+08','FARM_TREASURE_LOCKED'),
  (10,3,'06','2026-12-14 09:00:00+08','FARM_TREASURE_NOT_OWNED'),
  (11,2,NULL,'2026-12-21 05:00:00+08',NULL),
  (12,3,'03','2026-12-21 08:00:00+08','FARM_TREASURE_LOCKED')
 ) AS v(id,slot,piece,at_time,expected) ORDER BY id LOOP
  r:=('b1000000-0000-4000-8000-'||lpad(step.id::text,12,'0'))::uuid;
  BEGIN
   first_receipt:=public.farm_v2_terrace_treasure_edit_at(a,r,step.slot,step.piece,step.at_time::timestamptz);
   IF step.expected IS NOT NULL OR first_receipt->>'status' IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'TREASURE_BOUNDARY_UNEXPECTED_SUCCESS %',step.id;
   END IF;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM IS DISTINCT FROM step.expected THEN RAISE; END IF;
  END;
 END LOOP;
 r:='b1000000-0000-4000-8000-000000000005';
 IF public.farm_v2_terrace_treasure_edit_at(a,r,1,'02','2026-12-22 08:00+08')->'slots'
     IS DISTINCT FROM '["02",null,null]'::jsonb
 OR (SELECT count(*) FROM public.farm_v2_terrace_treasure_edits WHERE user_id=a)<>5
 OR (SELECT count(*) FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a)<>3
 THEN RAISE EXCEPTION 'TREASURE_REPLAY_CHANGED_ASSETS_OR_RECEIPT'; END IF;
 BEGIN
  PERFORM public.farm_v2_terrace_treasure_edit_at(a,r,2,'02','2026-12-22 08:00+08');
  RAISE EXCEPTION 'TREASURE_MISMATCH_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_TREASURE_REQUEST_CONFLICT' THEN RAISE; END IF;
 END;
 IF public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 05:01+08')->>'zhuguo_bonus_bps' IS DISTINCT FROM '500'
 OR public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 08:01+08')->>'putiguo_bonus_bps' IS DISTINCT FROM '500'
 OR public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 08:01:03+08')->>'zaohuaguo_bonus_bps' IS DISTINCT FROM '500'
 OR public.farm_v2_terrace_treasure_effects_at(a,'2026-12-21 05:00+08')->>'zaohuaguo_bonus_bps' IS DISTINCT FROM '0'
 OR public.farm_v2_terrace_treasure_effects_at(a,'infinity') IS NOT NULL
 THEN RAISE EXCEPTION 'TREASURE_EFFECTS_HISTORY_MISMATCH'; END IF;
 IF has_function_privilege('farm_v2_runtime','public.farm_v2_terrace_treasure_edit_at(uuid,uuid,integer,text,timestamptz)','EXECUTE')
 OR has_function_privilege('farm_v2_runtime','public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text)','EXECUTE')
 THEN RAISE EXCEPTION 'TREASURE_PORTAL_PERMISSION_MISMATCH'; END IF;
END $display$;
DO $mark_rate$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000201';
BEGIN
 INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at) VALUES
 (a,'04','2026-12-13 04:59+08'),(a,'05','2026-12-13 04:59+08');
 PERFORM public.farm_v2_terrace_treasure_edit_at(a,'b1000000-0000-4000-8000-000000000141',1,'04','2026-12-14 05:01+08');
 PERFORM public.farm_v2_terrace_treasure_edit_at(a,'b1000000-0000-4000-8000-000000000142',2,'05','2026-12-14 05:02+08');
 IF public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 05:00+08')->>'mark_bonus_bps' IS DISTINCT FROM '0'
 OR public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 05:02+08')->>'mark_bonus_bps' IS DISTINCT FROM '500'
 OR public.farm_v2_terrace_treasure_effects_at(a,'2026-12-14 05:02+08')->>'double_damage_chance_bps' IS DISTINCT FROM '1000'
 THEN RAISE EXCEPTION 'TREASURE_MARK_RATE_OR_DISTINCT_DAMAGE_RATE_WRONG'; END IF;
END $mark_rate$;
SET SESSION AUTHORIZATION farm_v2_runtime;
BEGIN;
DO $real$
BEGIN
 IF public.farm_v2_terrace_treasure_display_edit('b1000000-0000-4000-8000-000000000001',
   'b1000000-0000-4000-8000-000000000101',1,'01')->'slots' IS DISTINCT FROM '["01",null,null]'::jsonb
 THEN RAISE EXCEPTION 'TREASURE_RUNTIME_SNAPSHOT_MISMATCH'; END IF;
END $real$;
ROLLBACK;
RESET SESSION AUTHORIZATION;
DO $rollback$
BEGIN
 IF EXISTS(SELECT FROM public.farm_v2_terrace_treasure_edits WHERE request_id='b1000000-0000-4000-8000-000000000101')
 THEN RAISE EXCEPTION 'TREASURE_ROLLBACK_LEAK'; END IF;
END $rollback$;
\echo TREASURE_DISPLAY_WINDOW_PG16_PASS
