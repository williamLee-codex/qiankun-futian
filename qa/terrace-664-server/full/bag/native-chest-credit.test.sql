SET farm_v2.terrace_isolated='synthetic-proof-only';
SET terrace_chest.qa='disposable';
BEGIN;
DO $proof$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); missing uuid:=gen_random_uuid(); team uuid:=gen_random_uuid();
 q uuid:=gen_random_uuid(); qx uuid:=gen_random_uuid(); seed uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid();
 i int; it text; rec jsonb; w date; tm timestamptz:=statement_timestamp()+interval '1 second'; native_item text;
 sand text:=U&'\860A\9748\7802'; jade text:=U&'\4E5D\9704\7389\9AD3';
BEGIN
 IF to_regclass('terrace_chest.native_open_events') IS NULL THEN RAISE EXCEPTION 'NATIVE_OPEN_EVENTS_MISSING'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT x::text,'{}',jsonb_build_object('workshop',jsonb_build_object('pots','[]'::jsonb,'materials',jsonb_build_object(sand,10,jade,1))),'{}','{}','{}'
 FROM unnest(ARRAY[a,b]) x;
 FOR i IN 0..3 LOOP
  PERFORM terrace_chest.award_seeded(a,seed,'rank',(i+1)::smallint,'F',0,7000,0,i);
  PERFORM terrace_chest.award_seeded(a,seed,'rank',(i+5)::smallint,'L',0,5000,0,i);
  PERFORM terrace_chest.award_seeded(a,seed,'rank',(i+9)::smallint,'X',0,5000,0,i);
 END LOOP;
 PERFORM terrace_chest.award_seeded(a,seed,'rank',13::smallint,'L',0,8500,0,0);
 PERFORM terrace_chest.award_seeded(a,seed,'rank',14::smallint,'X',0,9000,0,0);
 IF terrace_tap_qa.open_into_farm(missing,gen_random_uuid(),'F',NULL)->>'status'<>'not_initialized'
 OR terrace_chest.bag_summary(b)<>'{}'::jsonb OR terrace_chest.bag_summary(a)<>'{"F":4,"L":5,"X":5}'::jsonb
 THEN RAISE EXCEPTION 'PRIVATE_SEALED_STATE'; END IF;
 rec:=terrace_tap_qa.open_into_farm(a,q,'F',NULL);
 IF rec->>'status'<>'opened' OR jsonb_array_length(rec->'items')<>4
 OR terrace_tap_qa.open_into_farm(a,q,'F',NULL) IS DISTINCT FROM rec
 OR terrace_tap_qa.open_into_farm(a,q,'F',1)->>'status'<>'request_conflict'
 THEN RAISE EXCEPTION 'NATIVE_FIFO_REPLAY:%',rec; END IF;
 IF (terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'L',NULL)->>'status') IS DISTINCT FROM 'opened'
 OR (terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'X',NULL)->>'status') IS DISTINCT FROM 'opened'
 THEN RAISE EXCEPTION 'NATIVE_REMAINING_TIERS'; END IF;
 FOR i IN 1..12 LOOP
   it:='T'||lpad(i::text,2,'0');
   native_item:='farm_tian_gong_'||lower(it);
   IF (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id=native_item) IS DISTINCT FROM 1
   OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND item_id=native_item AND source_type='farm_v2_terrace_chest_open')<>1
   OR terrace_tap_qa.chest_talisman_credit(a,it,tm)<>1
   THEN RAISE EXCEPTION 'NATIVE_SKU_MISSING:%',it; END IF;
 END LOOP;
 IF (SELECT warehouse_state#>>ARRAY['workshop','materials',sand] FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '11'
 OR (SELECT warehouse_state#>>ARRAY['workshop','materials',jade] FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '3'
 THEN RAISE EXCEPTION 'AUTHORITATIVE_MATERIALS'; END IF;
 SELECT week_key INTO w FROM farm_v2_terrace.clock_at(tm);
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(team,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT team,w,l.layer,k,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) k;
 PERFORM farm_v2_terrace.seal_layout(team,w);
 IF farm_v2_terrace.law_join_at(team,a,tm)<>'ok' THEN RAISE EXCEPTION 'NATIVE_CHEST_FIXTURE_JOIN'; END IF;
 rec:=farm_v2_terrace.tian_gong_approved_use_at(a,gen_random_uuid(),team,w,'T01',NULL,NULL,tm);
 IF rec->>'status' IS DISTINCT FROM 'ok' OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t01') IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'CHEST_TALISMAN_NOT_SPENDABLE:%',rec; END IF;
 -- One known effect followed by an unmapped fruit: whole batch must remain sealed.
 PERFORM terrace_chest.award_seeded(a,bad,'rank',1::smallint,'X',0,9000,0,0);
 PERFORM terrace_chest.award_seeded(a,bad,'rank',2::smallint,'X',0,2500,0,0);
 rec:=terrace_tap_qa.open_into_farm(a,qx,'X',NULL);
 IF rec->>'status'<>'inventory_unavailable' OR terrace_chest.bag_summary(a)<>'{"X":2}'::jsonb
 OR EXISTS(SELECT FROM terrace_chest.open_receipts WHERE request_id=qx)
 OR EXISTS(SELECT FROM terrace_chest.qa_inventory_grants)
 OR (SELECT count(*) FROM terrace_chest.native_open_events WHERE owner_id=a)<>14
 OR (SELECT warehouse_state#>>ARRAY['workshop','materials',jade] FROM public.farm_v2_player_state WHERE user_id=a::text) IS DISTINCT FROM '3'
 OR farm_v2_terrace.fruit_shop_balance_at(a,tm) IS DISTINCT FROM '{"zhuguo":0,"putiguo":0,"zaohuaguo":0}'::jsonb
 OR has_function_privilege('authenticated','terrace_tap_qa.open_into_farm(uuid,uuid,text,int)','EXECUTE')
 THEN RAISE EXCEPTION 'UNMAPPED_FRUIT_BATCH_NOT_ATOMIC:%',rec; END IF;
 RAISE NOTICE 'PASS: twelve authoritative consumable balances and ledgers, real T01 debit, two authoritative materials, receipt/idempotency, actor isolation, mixed fruit fails closed without inventory/QA/receipt changes';
END $proof$;
ROLLBACK;
