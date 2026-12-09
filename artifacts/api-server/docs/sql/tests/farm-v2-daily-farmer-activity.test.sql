-- Isolated synthetic integration. Entire business-data test rolls back.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE u text := '00000000-0000-4000-8000-000000000001';
 d date := public.farm_v2_activity_day_key();
 start_ms bigint := (extract(epoch FROM ((d::timestamp+interval '5 hours') AT TIME ZONE 'Asia/Taipei'))*1000)::bigint;
 evidence jsonb; summary jsonb;
BEGIN
 IF current_database() <> 'farm_v2_farmer_activity_qa' OR inet_server_port() <> 57613 THEN
   RAISE EXCEPTION 'ISOLATED FARMER DAILY TEST ONLY';
 END IF;
 ASSERT NOT has_function_privilege('farm_v2_runtime','public.farm_v2_daily_farmer_completed_mutation()','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.farm_v2_daily_farmer_completed_mutation()','EXECUTE');
 ASSERT public.farm_v2_activity_day_key(to_timestamp((start_ms-1)/1000.0))=d-1;
 ASSERT public.farm_v2_activity_day_key(to_timestamp(start_ms/1000.0))=d;

 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u,'{}','{}','{}','{}','{}');
 INSERT INTO public.farm_v2_activity_day(user_id,day,tasks) VALUES(u,d,
 '[{"id":"plant_once","label":"種植一次","target":1,"event":"plant","mode":"occurrences"},
   {"id":"plant_10","label":"種植10株","target":10,"event":"plant"},
   {"id":"harvest_10","label":"收穫10株","target":10,"event":"harvest"},
   {"id":"harvest_two_species","label":"收穫兩種作物","target":2,"event":"harvest","mode":"species"},
   {"id":"inspect","label":"查看靈獸","target":1,"event":"inspect_pet"},
   {"id":"visit","label":"拜訪好友一次","target":1,"event":"visit_friend"}]');

 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response)
 VALUES(u,'legacy-aggregate','FARMER_SETTLE','COMPLETED','{"creditedQuantity":500,"warehouse":{}}');
 evidence := jsonb_build_object('creditedQuantity',600,'farmerActivity',jsonb_build_array(
   jsonb_build_object('event','plant','quantity',10,'species',2,'occurredAt',start_ms-1),
   jsonb_build_object('event','harvest','quantity',20,'species',1,'occurredAt',start_ms-1),
   jsonb_build_object('event','harvest','quantity',7,'species',2,'occurredAt',start_ms),
   jsonb_build_object('event','plant','quantity',10,'species',2,'occurredAt',start_ms+1),
   jsonb_build_object('event','harvest','quantity',3,'species',2,'occurredAt',start_ms+1),
   jsonb_build_object('event','harvest','quantity',3,'species',5,'occurredAt',start_ms+1),
   jsonb_build_object('event','plant','quantity',0,'species',2,'occurredAt',start_ms),
   jsonb_build_object('event','plant','quantity',99,'species',2,'occurredAt',start_ms),
   jsonb_build_object('event','plant','quantity',10,'species',2,'occurredAt',start_ms+172800000)));
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response,updated_at)
 VALUES(u,'pending','FARMER_SETTLE','PENDING',evidence,to_timestamp((start_ms+3000)/1000.0)),
       (u,'other-action','FARMER_PREF:2:true','COMPLETED',evidence,to_timestamp((start_ms+3000)/1000.0)),
       (u,'compensated','FARMER_SETTLE','COMPENSATED',evidence,to_timestamp((start_ms+3000)/1000.0));
 ASSERT NOT EXISTS(SELECT FROM public.farm_v2_activity_event WHERE user_id=u);
 BEGIN
   UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='pending';
   ASSERT (SELECT count(*)=4 FROM public.farm_v2_activity_event WHERE user_id=u);
   RAISE EXCEPTION 'deliberate rollback';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='deliberate rollback';
 END;
 ASSERT NOT EXISTS(SELECT FROM public.farm_v2_activity_event WHERE user_id=u);
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='pending';
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='pending';
 ASSERT (SELECT count(*)=4 AND count(DISTINCT day)=1 AND min(day)=d FROM public.farm_v2_activity_event WHERE user_id=u);
 ASSERT (SELECT sum(quantity)=13 AND count(DISTINCT species)=2 FROM public.farm_v2_activity_event WHERE user_id=u AND event_type='harvest');
 ASSERT (SELECT sum(quantity)=10 AND count(*)=1 FROM public.farm_v2_activity_event WHERE user_id=u AND event_type='plant');
 ASSERT NOT EXISTS(SELECT FROM public.farm_v2_activity_claim WHERE user_id=u);
 summary := public.farm_v2_activity_summary(u);
 ASSERT summary->>'points'='80';
 ASSERT summary->'tasks'->0->>'progress'='1';
 ASSERT summary->'tasks'->1->>'progress'='10';
 ASSERT summary->'tasks'->3->>'progress'='2';

 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response)
 VALUES(u,'old-manual','SOW:1','COMPLETED','{"land":{"plantedQuantity":20}}');
 ASSERT (SELECT count(*)=5 FROM public.farm_v2_activity_event WHERE user_id=u);
END
$test$;
ROLLBACK;
