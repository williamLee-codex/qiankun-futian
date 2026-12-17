\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-tap-source-v1-up.sql
DO $seal$
DECLARE
 a constant uuid:='b1000000-0000-4000-8000-000000000001';
 t constant uuid:='d5000000-0000-4000-8000-000000000099';
 w constant date:='2026-12-14'; r jsonb;
BEGIN
 r:=terrace_chest.seal_native_tap_v1(a,'committed-test','L','T11',1);
 IF r->>'tier' IS DISTINCT FROM 'L' OR r?'reward' OR r?'amount' OR
  r IS DISTINCT FROM terrace_chest.seal_native_tap_v1(a,'committed-test','F','vermilion_fruit',3)
 THEN RAISE EXCEPTION 'CHEST_NATIVE_SEAL_MUTABLE_OR_REVEALED'; END IF;
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'committed-test',t,w,1,'tap','{}','{"status":"ok","damage":90}');
 PERFORM terrace_chest.seal_native_tap_v1(a,'miss-test',NULL,NULL,NULL);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'miss-test',t,w,13,'gonggong','{}','{"status":"ok","damage":90}');
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 BEGIN
  PERFORM terrace_chest.seal_native_tap_v1(a,'bad-test','F','vermilion_fruit',4);
  PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'bad-test',t,w,1,'damage','{}','{"status":"ok","damage":80}');
  SET CONSTRAINTS terrace_chest.native_chest_tap_source_at_commit IMMEDIATE;
  RAISE EXCEPTION 'WRONG_SOURCE_SEALED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_NATIVE_CHEST_SOURCE_UNVERIFIED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 WHERE request_key='bad-test')
 OR has_function_privilege('farm_v2_runtime','terrace_chest.seal_native_tap_v1(uuid,text,text,text,integer,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'CHEST_NATIVE_SOURCE_PRIVILEGE_OR_ROLLBACK'; END IF;
END $seal$;
\echo TERRACE_NATIVE_CHEST_SOURCE_PG16_PASS

BEGIN;
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-dig-policy-private.sql
COMMIT;
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-draw-v1-up.sql
DO $policy$
DECLARE a constant uuid:='b1000000-0000-4000-8000-000000000001';
 t constant uuid:='d5000000-0000-4000-8000-000000000099';
 r jsonb; item record;
BEGIN
 BEGIN
  PERFORM terrace_chest.roll_and_seal_native_tap_v1(a,'unapproved-pool');
  RAISE EXCEPTION 'CHEST_UNAPPROVED_POOL_ACTIVE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_TALISMAN_POOL_POLICY_REQUIRED' THEN RAISE; END IF;
 END;
 INSERT INTO farm_v2_terrace_sealed_private.talisman_pool_policy_v1 VALUES(90,repeat('9',64),true);
 INSERT INTO farm_v2_terrace_sealed_private.talisman_pool_weight_v1 VALUES
 (90,'F','T01',2500),(90,'F','T03',2500),(90,'F','T04',2500),(90,'F','T08',2500),
 (90,'L','T02',2000),(90,'L','T05',2000),(90,'L','T06',2000),(90,'L','T09',2000),(90,'L','T11',2000),
 (90,'X','T07',3000),(90,'X','T10',3000),(90,'X','T12',4000);
 SELECT * INTO STRICT item FROM farm_v2_terrace_sealed_private.draw_dig_reward_v1('X');
 IF item.pool_version<>90 OR NOT terrace_chest.approved_award_v1('X',item.reward,item.amount)
 THEN RAISE EXCEPTION 'NATIVE_CHEST_SAMPLER_POLICY_INVALID'; END IF;
 r:=terrace_chest.roll_and_seal_native_tap_v1(a,'approved-sample');
 IF r?'reward' OR r?'amount' OR r->>'status' NOT IN ('no_drop','awarded')
 THEN RAISE EXCEPTION 'NATIVE_CHEST_SAMPLE_LEAK'; END IF;
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'approved-sample',t,'2026-12-07',1,'tap','{}','{"status":"ok","damage":70}');
 SET CONSTRAINTS ALL IMMEDIATE;
 UPDATE farm_v2_terrace_sealed_private.talisman_pool_policy_v1 SET enabled=false WHERE version=90;
 IF r IS DISTINCT FROM terrace_chest.roll_and_seal_native_tap_v1(a,'approved-sample')
 THEN RAISE EXCEPTION 'NATIVE_CHEST_REPLAY_REDRAWN_WITHOUT_ACTIVE_POOL'; END IF;
 BEGIN
  UPDATE farm_v2_terrace_sealed_private.talisman_pool_weight_v1 SET basis_points=9999 WHERE version=90 AND sku='T11';
  RAISE EXCEPTION 'PAST_CHEST_POLICY_EDITED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_DIG_POOL_HISTORY_IMMUTABLE' THEN RAISE; END IF;
 END;
 IF has_function_privilege('farm_v2_runtime','terrace_chest.roll_and_seal_native_tap_v1(uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'CHEST_SAMPLER_PUBLIC'; END IF;
END $policy$;
\echo TERRACE_NATIVE_CHEST_POLICY_GATING_PG16_PASS
