\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only';
SET terrace_chest.qa='disposable';
BEGIN;
DO $proof$
DECLARE a uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); seed uuid:=gen_random_uuid(); failed uuid:=gen_random_uuid();
 req uuid:=gen_random_uuid(); reject_id uuid; rec jsonb; w date; tm timestamptz:=statement_timestamp()+interval '1 second'; invalid boolean:=false;
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr()<>'127.0.0.1'::inet OR NOT terrace_spirit_qa.isolated()
 THEN RAISE EXCEPTION 'LOCAL_STAGE_ONLY'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{"workshop":{"pots":[],"materials":{}}}','{}','{}','{}'),(other::text,'{}','{}','{}','{}','{}');
 PERFORM terrace_chest.award_seeded(a,seed,'rank',1::smallint,'X',0,0,0,0);
 SELECT id INTO STRICT reject_id FROM terrace_chest.awards WHERE owner_id=a AND source_id=seed;
 BEGIN
  INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount) VALUES(reject_id,other,'vermilion_fruit',12);
 EXCEPTION WHEN SQLSTATE 'P73B1' THEN invalid:=SQLERRM='NATIVE_CHEST_FRUIT_RECEIPT_MISMATCH'; END;
 IF NOT invalid THEN RAISE EXCEPTION 'OWNER_MISMATCH_NOT_REJECTED'; END IF;
 invalid:=false;
 BEGIN
  INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount) VALUES(reject_id,a,'vermilion_fruit',13);
 EXCEPTION WHEN SQLSTATE 'P73B1' THEN invalid:=SQLERRM='NATIVE_CHEST_FRUIT_RECEIPT_MISMATCH'; END;
 IF NOT invalid THEN RAISE EXCEPTION 'AMOUNT_MISMATCH_NOT_REJECTED'; END IF;
 -- An exact immutable award with an opening event but no FIFO receipt is not spendable.
 PERFORM terrace_chest.award_seeded(other,seed,'rank',2::smallint,'X',0,0,0,0);
 INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount)
 SELECT id,owner_id,reward,amount FROM terrace_chest.awards WHERE owner_id=other AND source_id=seed;
 IF (farm_v2_terrace.fruit_shop_balance_at(other,tm)->>'zhuguo')::int<>0
 THEN RAISE EXCEPTION 'MISSING_FIFO_RECEIPT_CREDITED'; END IF;
 IF (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zhuguo')::int<>0 THEN RAISE EXCEPTION 'SEALED_ALREADY_CREDITED'; END IF;
 rec:=terrace_tap_qa.open_into_farm(a,req,'X',NULL);
 IF rec->>'status'<>'opened' OR rec#>>'{totals,vermilion_fruit}'<>'12'
 OR terrace_tap_qa.open_into_farm(a,req,'X',NULL) IS DISTINCT FROM rec
 OR (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zhuguo')::int<>12
 OR (farm_v2_terrace.fruit_shop_balance_at(other,tm)->>'zhuguo')::int<>0
 THEN RAISE EXCEPTION 'FRUIT_REPLAY_OR_AUTH:%',rec; END IF;
 SELECT week_key INTO w FROM farm_v2_terrace.clock_at(tm);
 rec:=farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T01',1,w,tm);
 IF rec->>'status'<>'ok' OR (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zhuguo')::int<>4
 THEN RAISE EXCEPTION 'FRUIT_NOT_SPENDABLE:%',rec; END IF;
 PERFORM terrace_chest.award_seeded(a,failed,'rank',1::smallint,'X',0,0,0,0);
 PERFORM terrace_chest.award_seeded(a,failed,'rank',2::smallint,'X',0,9000,0,0);
 req:=gen_random_uuid();
 rec:=terrace_tap_qa.open_into_farm(a,req,'X',NULL);
 IF rec->>'status'<>'inventory_unavailable' OR terrace_chest.bag_summary(a)<>'{"X":2}'::jsonb
 OR EXISTS(SELECT FROM terrace_chest.open_receipts WHERE request_id=req)
 OR EXISTS(SELECT FROM terrace_chest.qa_inventory_grants)
 OR (SELECT count(*) FROM terrace_chest.native_open_events WHERE owner_id=a)<>1
 OR (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zhuguo')::int<>4
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE actor_id=a)
 THEN RAISE EXCEPTION 'MIXED_FRUIT_NOT_ATOMIC:%',rec; END IF;
 RAISE NOTICE 'PASS native sealed/actor/amount checks, 12 chest fruit -> exact 8 spend -> 4; FIFO retry unchanged, mixed fruit + failing material fully rolls back';
END $proof$;
ROLLBACK;
