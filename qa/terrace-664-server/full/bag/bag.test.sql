
SET farm_v2.terrace_isolated='synthetic-proof-only';
SET terrace_chest.qa='disposable';
BEGIN;
DO $test$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 req_x uuid:=gen_random_uuid(); n uuid:=gen_random_uuid(); r jsonb; x jsonb;
 tm timestamptz:=statement_timestamp()+interval '1 second'; w date; old_time timestamptz:=statement_timestamp()-interval '1 second';
 balance jsonb;
BEGIN
 IF to_regprocedure('terrace_tap_qa.open_into_farm(uuid,uuid,text,integer)') IS NULL THEN RAISE EXCEPTION 'TERRACE_BAG_MISSING'; END IF;
 SELECT week_key INTO w FROM farm_v2_terrace.clock_at(tm);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{"workshop":{"pots":[],"materials":{"蘊靈砂":10,"九霄玉髓":2147483647}}}','{}','{}','{}');
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,q.slot,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) AS q(slot);
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,tm)<>'ok' THEN RAISE EXCEPTION 'LAW_JOIN'; END IF;
 PERFORM terrace_chest.award_seeded(a,n,'rank',1::smallint,'F',0,0,0,0);
 PERFORM terrace_chest.award_seeded(a,n,'rank',2::smallint,'F',0,5000,0,0);
 PERFORM terrace_chest.award_seeded(a,n,'rank',3::smallint,'F',0,7000,0,0);
 PERFORM terrace_chest.award_seeded(a,n,'rank',4::smallint,'L',0,8500,0,0);
 PERFORM terrace_chest.award_seeded(a,n,'rank',5::smallint,'X',0,2500,0,0);
 PERFORM terrace_chest.award_seeded(a,n,'rank',6::smallint,'X',0,9000,0,0);
 IF terrace_tap_qa.open_into_farm(b,gen_random_uuid(),'F',NULL)->>'status'<>'not_initialized'
 OR terrace_chest.bag_summary(a) IS DISTINCT FROM '{"F":3,"L":1,"X":2}'::jsonb
 OR farm_v2_terrace.fruit_shop_balance_at(a,tm) IS DISTINCT FROM '{"zhuguo":0,"putiguo":0,"zaohuaguo":0}'::jsonb
 THEN RAISE EXCEPTION 'PRE_OPEN'; END IF;
 r:=terrace_tap_qa.open_into_farm(a,req,'F',NULL);
 IF r->>'status'<>'opened' OR r->'totals' IS DISTINCT FROM '{"vermilion_fruit":3,"bodhi_fruit":1,"T01":1}'::jsonb
 OR farm_v2_terrace.fruit_shop_balance_at(a,tm) IS DISTINCT FROM '{"zhuguo":3,"putiguo":1,"zaohuaguo":0}'::jsonb
 OR farm_v2_terrace.fruit_shop_balance_at(a,old_time) IS DISTINCT FROM '{"zhuguo":0,"putiguo":0,"zaohuaguo":0}'::jsonb
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t01') IS DISTINCT FROM 1
 OR terrace_tap_qa.open_into_farm(a,req,'F',NULL) IS DISTINCT FROM r
 OR terrace_tap_qa.open_into_farm(a,req,'F',1)->>'status'<>'request_conflict'
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND source_type='farm_v2_terrace_chest_open')<>1
 THEN RAISE EXCEPTION 'F_NATIVE:%',r; END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(farm_v2_terrace.tian_gong_status_at(a,tm)->'items') i
  WHERE i->>'id'='T01' AND i->>'native_owned'='1' AND i->>'ledger_owned'='1')
 THEN RAISE EXCEPTION 'TALISMAN_NOT_USABLE'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T01',NULL,NULL,tm);
 IF r->>'status'<>'ok' OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t01') IS DISTINCT FROM 0 OR EXISTS(SELECT FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=a)
 THEN RAISE EXCEPTION 'TALISMAN_DEBIT:%',r; END IF;
 r:=terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'L',NULL);
 IF r->>'status'<>'opened' OR (SELECT warehouse_state#>>'{workshop,materials,蘊靈砂}' FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '11'
 THEN RAISE EXCEPTION 'SAND:%',r; END IF;
 x:=terrace_tap_qa.open_into_farm(a,req_x,'X',NULL);
 IF x->>'status'<>'inventory_unavailable' OR terrace_chest.bag_summary(a) IS DISTINCT FROM '{"X":2}'::jsonb
 OR (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zaohuaguo')::int<>0
 OR EXISTS(SELECT FROM terrace_chest.open_receipts WHERE owner_id=a AND request_id=req_x)
 THEN RAISE EXCEPTION 'FAILED_BATCH_CONSUMED:%',x; END IF;
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,materials,九霄玉髓}','1'::jsonb) WHERE user_id=a::text;
 x:=terrace_tap_qa.open_into_farm(a,req_x,'X',NULL);
 IF x->>'status'<>'opened' OR terrace_chest.bag_summary(a)<>'{}'::jsonb
 OR (farm_v2_terrace.fruit_shop_balance_at(a,tm)->>'zaohuaguo')::int<>3
 OR (SELECT warehouse_state#>>'{workshop,materials,九霄玉髓}' FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '3'
 OR (SELECT count(*) FROM terrace_chest.qa_inventory_grants WHERE owner_id=a)<>6
 OR has_function_privilege('authenticated','terrace_tap_qa.open_into_farm(uuid,uuid,text,int)','EXECUTE')
 THEN RAISE EXCEPTION 'X_NATIVE:%',x; END IF;
 RAISE NOTICE 'PASS native fruit/talisman/material; real bag debit; cross-account denial; batch rollback and retry';
END $test$;
ROLLBACK;
