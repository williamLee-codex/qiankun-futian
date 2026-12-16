DO $qa$
DECLARE u constant text:='92d50bd7-03ef-4352-99ec-34d5c1123a01';
        cutoff constant timestamptz:='2026-12-13 21:00:00Z';
        prior constant timestamptz:='2026-12-13 20:00:00Z';
        after_cutoff constant timestamptz:='2026-12-14 00:00:00Z';
        settled constant timestamptz:='2026-12-14 02:00:00Z';
        -- Receipt emitted by the land-1 offline replay case in farmerLandTransaction.test.ts.
        receipt constant jsonb:='{"farmerActivity":[{"event":"harvest","species":1,"quantity":20,"occurredAt":1797192000000},{"event":"plant","species":1,"quantity":20,"occurredAt":1797192000000},{"event":"harvest","species":1,"quantity":20,"occurredAt":1797206400000},{"event":"plant","species":1,"quantity":20,"occurredAt":1797206400000}]}';
        s jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=u)
    OR EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=u)
    OR EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u) THEN RAISE EXCEPTION 'FIXTURE_COLLISION'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u,'{}','{}','{}','{}','{}');
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response,created_at) VALUES
  (u,'farmer-complete','FARMER_SETTLE','PENDING',receipt,settled),
  (u,'farmer-no-events','FARMER_SETTLE','COMPLETED','{"creditedQuantity":18}',settled),
  (u,'farmer-future','FARMER_SETTLE','COMPLETED','{"farmerActivity":[{"event":"plant","species":1,"quantity":20,"occurredAt":1797217200000},{"event":"harvest","species":1,"quantity":0,"occurredAt":1797206400000},{"event":"harvest","species":2,"quantity":20,"occurredAt":"invalid"}]}',settled);
 IF EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u) THEN RAISE EXCEPTION 'UNPROVEN_FARMER_ACTIVITY_COUNTED'; END IF;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='farmer-complete';
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='farmer-complete';
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response,created_at)
 VALUES(u,'new-login-same-events','FARMER_SETTLE','COMPLETED',receipt,settled);
 IF (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u AND occurred_at=prior)<>2
    OR (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u AND occurred_at=after_cutoff)<>2
    OR (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u)<>4
 THEN RAISE EXCEPTION 'FARMER_CANONICAL_RECEIPT_MISMATCH'; END IF;
 s:=public.farm_v2_task_snapshot(u,prior,'ready');
 IF s->>'weeklyKey' IS DISTINCT FROM '2026-12-07'
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'daily') j WHERE j->>'id'='harvest' AND j->>'progress'='1')
 THEN RAISE EXCEPTION 'FARMER_PRE_CUTOFF_PROGRESS'; END IF;
 s:=public.farm_v2_task_snapshot(u,cutoff,'ready');
 IF s->>'weeklyKey' IS DISTINCT FROM '2026-12-14'
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'daily') j WHERE j->>'id'='harvest' AND j->>'progress'='1')
 THEN RAISE EXCEPTION 'FARMER_POST_CUTOFF_PROGRESS'; END IF;
 IF has_function_privilege('farm_v2_runtime','public.farm_v2_task_completed_farmer()','EXECUTE')
    OR has_function_privilege('authenticated','public.farm_v2_task_completed_farmer()','EXECUTE')
 THEN RAISE EXCEPTION 'FARMER_TRIGGER_DIRECT_EXECUTE'; END IF;
END $qa$;
SELECT 'FARMER_TASK_CANONICAL_RECEIPTS_DEDUP_AND_0500_PASS' AS result;
