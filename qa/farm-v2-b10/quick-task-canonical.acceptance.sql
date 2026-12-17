DO $qa$
DECLARE u constant text:='6feb10d9-82c4-47e4-91b8-d87964cf0cb6';
        prior constant timestamptz:='2026-12-13 20:59:59Z';
        cutoff constant timestamptz:='2026-12-13 21:00:00Z';
        s jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=u)
    OR EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=u)
    OR EXISTS(SELECT 1 FROM public.farm_v2_task_event WHERE user_id=u) THEN RAISE EXCEPTION 'FIXTURE_COLLISION'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u,'{}','{}','{}','{}','{}');
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response,created_at) VALUES
 (u,'quick-case','QUICK:smart:start','PENDING','{"harvested":[2,2,7],"sown":[3,4,"5"],"confirmation":null}',prior),
 (u,'quick-quote','QUICK:smart:start','COMPLETED','{"harvested":[],"sown":[],"confirmation":{"quote":"3:2"}}',cutoff),
 (u,'quick-manual','SOW:1','COMPLETED','{"land":{"plantedQuantity":3}}',cutoff);
 IF (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u)<>1 THEN RAISE EXCEPTION 'UNCOMMITTED_OR_QUOTE_COUNTED'; END IF;
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='quick-case';
 UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED' WHERE user_id=u AND request_id='quick-case';
 IF (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u AND occurred_at=prior AND event_type='plant')<>2
 OR (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u AND occurred_at=prior AND event_type='harvest')<>1
 OR (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=u AND occurred_at=cutoff)<>1
 THEN RAISE EXCEPTION 'QUICK_CANONICAL_PROGRESS_MISMATCH'; END IF;
 s:=public.farm_v2_task_snapshot(u,prior,'ready');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'daily') j WHERE j->>'id'='harvest' AND (j->>'progress')::int>0) THEN RAISE EXCEPTION 'QUICK_PANEL_HARVEST_NOT_COUNTED'; END IF;
 s:=public.farm_v2_task_snapshot(u,cutoff,'ready');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'daily') j WHERE j->>'id'='harvest' AND j->>'progress'='0') THEN RAISE EXCEPTION 'QUICK_CROSS_WEEK_LEAK'; END IF;
 IF has_function_privilege('farm_v2_runtime','public.farm_v2_task_completed_quick()','EXECUTE')
   OR has_function_privilege('authenticated','public.farm_v2_task_completed_quick()','EXECUTE') THEN RAISE EXCEPTION 'QUICK_TRIGGER_DIRECT_EXECUTE'; END IF;
END $qa$;
SELECT 'QUICK_TASK_CANONICAL_MULTI_FIELD_REPLAY_0500_PASS' AS result;
