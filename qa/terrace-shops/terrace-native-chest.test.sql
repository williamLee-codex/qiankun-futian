-- Exact public consumable constraint was read from the formal catalog.
ALTER TABLE public.farm_v2_consumable_balances DROP CONSTRAINT farm_v2_consumable_balances_item_id_check;
ALTER TABLE public.farm_v2_consumable_balances ADD CONSTRAINT farm_v2_consumable_balances_item_id_v2_check
 CHECK (item_id IN ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade'));
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user_id text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fixture$
 SELECT user_id::uuid FROM public.farm_v2_player_state WHERE user_id=p_user_id
 AND current_database()='farm_fruit_fulfillment_forward_pg16' AND inet_server_addr()='127.0.0.1'::inet
$fixture$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC;
CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY);
INSERT INTO public.core_wallets VALUES(:'buyer'),(:'other'),('d4000000-0000-4000-8000-000000000100');
\ir ../../deploy/farm-v2-api/migrations/terrace-native-talisman-bag-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-awards-v1-up.sql
BEGIN;
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql
COMMIT;
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-delivery-v1-up.sql

\if :{?native_layer_fruit}
\ir terrace-native-layer-fruit.test.sql
\quit
\endif
\if :{?native_mark_effects}
\ir terrace-native-mark-effects.test.sql
\quit
\endif
\if :{?native_obstacle_events}
\ir terrace-native-obstacle-events.test.sql
\quit
\endif
\if :{?native_damage_spells}
\ir terrace-native-damage-spells.test.sql
\quit
\endif
\if :{?native_chest_source}
\ir terrace-native-chest-source.test.sql
\quit
\endif
INSERT INTO farm_v2_terrace_sealed_private.rank_receipt(payout_id,owner_id,week_key,board,place,settlement_sha,authorized_policy_id,item_count,locked_at) VALUES
('d4000000-0000-4000-8000-000000000003',:'buyer','2026-12-07','marks',3,repeat('a',64),'d4000000-0000-4000-8000-000000000088',1,'2026-12-16 05:02+08'),
('d4000000-0000-4000-8000-000000000006',:'other','2026-12-07','marks',4,repeat('a',64),'d4000000-0000-4000-8000-000000000088',1,'2026-12-16 05:02+08'),
('d4000000-0000-4000-8000-000000000101','d4000000-0000-4000-8000-000000000100','2026-12-07','breaks',2,
 repeat('a',64),'d4000000-0000-4000-8000-000000000088',1,'2026-12-16 05:00+08');
INSERT INTO farm_v2_terrace_sealed_private.rank_receipt_item VALUES
('d4000000-0000-4000-8000-000000000003',1,'L','spirit_sand',2,1),
('d4000000-0000-4000-8000-000000000006',1,'L','spirit_sand',2,1),
('d4000000-0000-4000-8000-000000000101',1,'X','creation_fruit',3,1);
INSERT INTO farm_v2_terrace_sealed_private.awards(id,owner_id,source_id,source_kind,ordinal,awarded_at,tier,reward,amount) VALUES
('d4000000-0000-4000-8000-000000000011',:'buyer','d4000000-0000-4000-8000-000000000001','tap',1,'2026-12-16 05:01+08','L','T11',1),
('d4000000-0000-4000-8000-000000000012',:'buyer','d4000000-0000-4000-8000-000000000002','tap',1,'2026-12-16 05:00+08','L','vermilion_fruit',6),
('d4000000-0000-4000-8000-000000000013',:'buyer','d4000000-0000-4000-8000-000000000003','rank',1,'2026-12-16 05:02+08','L','spirit_sand',2),
('d4000000-0000-4000-8000-000000000014',:'other','d4000000-0000-4000-8000-000000000004','tap',1,'2026-12-16 05:00+08','L','vermilion_fruit',7),
('d4000000-0000-4000-8000-000000000015',:'other','d4000000-0000-4000-8000-000000000005','tap',1,'2026-12-16 05:00+08',NULL,NULL,NULL);
DO $security$
BEGIN
 IF EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) a(role)
  WHERE has_table_privilege(a.role,'farm_v2_terrace_sealed_private.awards','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(a.role,'terrace_chest.native_open_events','SELECT,INSERT,UPDATE,DELETE'))
 OR has_function_privilege('service_role','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)','EXECUTE')
 OR terrace_chest.approved_award_v1('X','T11',1)
 THEN RAISE EXCEPTION 'NATIVE_CHEST_PRIVATE_SOURCE_OR_GRADE'; END IF;
 BEGIN
  UPDATE farm_v2_terrace_sealed_private.awards SET amount=8 WHERE reward='vermilion_fruit';
  RAISE EXCEPTION 'TREASURE_SEAL_EDITABLE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEALED_IMMUTABLE' THEN RAISE; END IF;
 END;
END $security$;

\if :{?native_chest_race}
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
VALUES ('d4000000-0000-4000-8000-000000000100','{}','{"workshop":{"pots":[]}}','{}','{}','{}');
INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_id,source_kind,ordinal,awarded_at,tier,reward,amount)
VALUES ('d4000000-0000-4000-8000-000000000100','d4000000-0000-4000-8000-000000000101','rank',1,
 '2026-12-16 05:00+08','X','creation_fruit',3);
UPDATE farm_v2_terrace_chest_delivery.native_gate_v1 SET enabled=true WHERE singleton;
\quit
\endif

SET SESSION AUTHORIZATION farm_v2_runtime;
DO $closed$
BEGIN
 IF farm_v2_terrace_chest_delivery.read_mine('b1000000-0000-4000-8000-000000000001')->>'status' IS DISTINCT FROM 'unavailable'
 THEN RAISE EXCEPTION 'CHEST_NATIVE_GATE_INITIAL_OPEN'; END IF;
END $closed$;
RESET SESSION AUTHORIZATION;
UPDATE farm_v2_terrace_chest_delivery.native_gate_v1 SET enabled=true WHERE singleton;

SET SESSION AUTHORIZATION farm_v2_runtime;
DO $open$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000001';
 b constant uuid:='b1000000-0000-4000-8000-000000000002';
 single_id constant uuid:='d4000000-0000-4000-8000-000000000021';
 batch_id constant uuid:='d4000000-0000-4000-8000-000000000022';
 r jsonb; summary jsonb;
BEGIN
 summary:=farm_v2_terrace_chest_delivery.read_mine(a);
 IF summary IS DISTINCT FROM '{"status":"ok","sealed":{"L":3}}'::jsonb
 THEN RAISE EXCEPTION 'SEALED_NATIVE_COUNTS_OR_DISCLOSURE'; END IF;
 r:=farm_v2_terrace_chest_delivery.open_mine(a,single_id,'L',1);
 IF r#>>'{items,0,chest_id}' IS DISTINCT FROM 'd4000000-0000-4000-8000-000000000012'
 OR r#>>'{totals,vermilion_fruit}' IS DISTINCT FROM '6'
 OR farm_v2_terrace_chest_delivery.open_mine(a,single_id,'L',1) IS DISTINCT FROM r
 OR farm_v2_terrace_chest_delivery.open_mine(a,single_id,'L',2147483647)->>'status' IS DISTINCT FROM 'request_conflict'
 THEN RAISE EXCEPTION 'NATIVE_CHEST_FIFO_OR_REPLAY'; END IF;
 r:=farm_v2_terrace_chest_delivery.open_mine(a,batch_id,'L',2147483647);
 IF jsonb_array_length(r->'items') IS DISTINCT FROM 2 OR r#>>'{totals,T11}' IS DISTINCT FROM '1'
 OR r#>>'{totals,spirit_sand}' IS DISTINCT FROM '2'
 OR farm_v2_terrace_chest_delivery.open_mine(a,batch_id,'L',2147483647) IS DISTINCT FROM r
 OR farm_v2_terrace_chest_delivery.read_mine(a) IS DISTINCT FROM '{"status":"ok","sealed":{}}'::jsonb
 OR farm_v2_terrace_chest_delivery.read_mine(b) IS DISTINCT FROM '{"status":"ok","sealed":{"L":1}}'::jsonb
 THEN RAISE EXCEPTION 'NATIVE_CHEST_BULK_OR_ACTOR'; END IF;
END $open$;
RESET SESSION AUTHORIZATION;
INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_id,source_kind,ordinal,awarded_at,tier,reward,amount) VALUES
(:'other','d4000000-0000-4000-8000-000000000006','rank',1,'2026-12-16 05:02+08','L','spirit_sand',2);
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $fail_safe$
BEGIN
 BEGIN
  PERFORM farm_v2_terrace_chest_delivery.open_mine('b1000000-0000-4000-8000-000000000002',
  'd4000000-0000-4000-8000-000000000023','L',2147483647);
  RAISE EXCEPTION 'NATIVE_CHEST_INVALID_ASSET_WRITE_SUCCEEDED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'NATIVE_CHEST_MATERIAL_STATE_INVALID' THEN RAISE; END IF;
 END;
END $fail_safe$;
RESET SESSION AUTHORIZATION;
DO $final$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000001';
 b constant uuid:='b1000000-0000-4000-8000-000000000002';
BEGIN
 IF (SELECT sum(zhu) FROM public.farm_v2_terrace_fruit_grants WHERE user_id=a AND source LIKE 'terrace_chest_open:%') IS DISTINCT FROM 6::bigint
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t11') IS DISTINCT FROM 1
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND item_id='farm_tian_gong_t11')<>1
 OR (SELECT warehouse_state#>>ARRAY['workshop','materials',U&'\860A\9748\7802'] FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '2'
 OR EXISTS(SELECT FROM public.farm_v2_terrace_fruit_grants WHERE user_id=b AND source LIKE 'terrace_chest_open:%')
 OR (SELECT count(*) FROM farm_v2_terrace_sealed_private.opened_evidence WHERE owner_id=a)<>3
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.opened_evidence WHERE owner_id=b)
 OR EXISTS(SELECT FROM terrace_chest.native_open_events WHERE owner_id=b)
 OR EXISTS(SELECT FROM terrace_chest.open_receipts WHERE owner_id=b)
 THEN RAISE EXCEPTION 'NATIVE_CHEST_ASSET_ENTRY_OR_ROLLBACK_DRIFT'; END IF;
END $final$;
\echo TERRACE_NATIVE_CHEST_DELIVERY_PG16_PASS
