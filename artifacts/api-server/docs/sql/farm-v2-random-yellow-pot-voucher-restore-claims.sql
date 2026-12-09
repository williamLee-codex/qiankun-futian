BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Stop new voucher issuance, while leaving all existing voucher receipts available to redeem.
CREATE OR REPLACE FUNCTION farm_v2_rewards.activity(p_user_id text, p_action text DEFAULT 'status'::text, p_milestone integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE owner_id uuid; d date:=public.farm_v2_activity_day_key(); s jsonb; p public.farm_v2_player_state%ROWTYPE;
 w jsonb; workshop jsonb; reward jsonb; species integer; pot_id uuid; sand bigint;
BEGIN
 IF p_action IS NULL OR p_action NOT IN('status','claim','inspect_warehouse','inspect_pet') THEN RAISE EXCEPTION 'UNKNOWN_ACTIVITY_ACTION'; END IF;
 IF (p_action='claim' AND (p_milestone IS NULL OR p_milestone NOT IN(30,60,100))) OR (p_action<>'claim' AND p_milestone IS NOT NULL) THEN RAISE EXCEPTION 'INVALID_ACTIVITY_MILESTONE'; END IF;
 owner_id:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 IF owner_id IS NULL THEN RETURN public.farm_v2_activity_summary(p_user_id,'unverified_identity'); END IF;
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_user_id FOR UPDATE;
 PERFORM public.farm_v2_activity_ensure_day(p_user_id);
 PERFORM 1 FROM public.farm_v2_activity_day WHERE user_id=p_user_id AND day=d FOR UPDATE;
 IF p_action='inspect_warehouse' THEN PERFORM public.farm_v2_record_activity_event(p_user_id,'inspect_warehouse:'||d,'inspect_warehouse',1);
 ELSIF p_action='inspect_pet' THEN
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(p.pet_state->'owned','[]')) pet WHERE pet IN('尋星犬','辟邪狻猊')) AND p.effective_paid_crystals<450 THEN RETURN public.farm_v2_activity_summary(p_user_id,'locked'); END IF;
   PERFORM public.farm_v2_record_activity_event(p_user_id,'inspect_pet:'||d,'inspect_pet',1);
 ELSIF p_action='claim' THEN
   IF EXISTS(SELECT 1 FROM public.farm_v2_activity_claim WHERE user_id=p_user_id AND day=d AND milestone=p_milestone) THEN RETURN public.farm_v2_activity_summary(p_user_id,'already_claimed'); END IF;
   s:=public.farm_v2_activity_summary(p_user_id);
   IF (s->>'points')::integer<p_milestone THEN RETURN public.farm_v2_activity_summary(p_user_id,'locked'); END IF;
   IF p_milestone IN(60,100) AND EXISTS(SELECT 1 FROM public.farm_v2_mutation m
     WHERE m.user_id=p_user_id AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
       AND m.wallet_transaction->'assetPlan' IS NOT NULL) THEN
     RETURN public.farm_v2_activity_summary(p_user_id,'recovery_required');
   END IF;
   IF p_milestone=30 THEN
     PERFORM public.farm_v2_activity_credit_coins(owner_id,p_user_id,d);
     reward:=jsonb_build_object('coins',10);
   ELSE
     w:=p.warehouse_state;
     IF jsonb_typeof(w) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ACTIVITY_INVALID_WAREHOUSE'; END IF;
     IF w ? 'workshop' AND jsonb_typeof(w->'workshop') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ACTIVITY_INVALID_WORKSHOP'; END IF;
     workshop:=COALESCE(w->'workshop',jsonb_build_object('pots','[]'::jsonb,'decor','[]'::jsonb,'potGallery','{}'::jsonb,'decorGallery','{}'::jsonb,'materials',jsonb_build_object('蘊靈砂',0,'九霄玉髓',0)));
     IF jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array' OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ACTIVITY_INVALID_WORKSHOP_INVENTORY'; END IF;
     IF jsonb_typeof(workshop#>'{materials,蘊靈砂}') IS DISTINCT FROM 'number' OR COALESCE(workshop#>>'{materials,蘊靈砂}','') !~ '^[0-9]{1,10}$' THEN RAISE EXCEPTION 'ACTIVITY_INVALID_SPIRIT_SAND'; END IF;
     sand:=(workshop#>>'{materials,蘊靈砂}')::bigint;
     IF sand>2147483646 THEN RAISE EXCEPTION 'ACTIVITY_SPIRIT_SAND_OVERFLOW'; END IF;
     IF p_milestone=60 THEN
       species:=1+floor(random()*6)::integer; pot_id:=gen_random_uuid();
       reward:=jsonb_build_object('id',pot_id,'species',species,'grade','黃','displayed',false,'acquiredAt',floor(extract(epoch FROM clock_timestamp())*1000)::bigint);
       workshop:=jsonb_set(workshop,'{pots}',COALESCE(workshop->'pots','[]')||jsonb_build_array(reward));
     ELSE
       reward:=jsonb_build_object('material','蘊靈砂','quantity',1);
       workshop:=jsonb_set(workshop,'{materials}',COALESCE(workshop->'materials','{}')||jsonb_build_object('蘊靈砂',sand+1));
     END IF;
     UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',workshop),updated_at=clock_timestamp() WHERE user_id=p_user_id;
   END IF;
   INSERT INTO public.farm_v2_activity_claim(user_id,day,milestone,reward) VALUES(p_user_id,d,p_milestone,reward);
   RETURN public.farm_v2_activity_summary(p_user_id,'claimed');
 END IF;
 RETURN public.farm_v2_activity_summary(p_user_id);
END $function$;
CREATE OR REPLACE FUNCTION farm_v2_rewards.recurring_tasks(p_user text, p_period text DEFAULT NULL::text, p_task text DEFAULT NULL::text, p_expected date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE player public.farm_v2_player_state%ROWTYPE; owner_id uuid; at_time timestamptz:=clock_timestamp();
 period_key date; task record; result jsonb; source_key text; receipt jsonb;
 w jsonb; workshop jsonb; material text; amount integer; pots jsonb; i integer;
BEGIN
 owner_id:=public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF owner_id IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF p_period IS NULL AND p_task IS NULL AND p_expected IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_user) THEN
    RETURN jsonb_build_object('status','not_initialized');
  END IF;
  RETURN public.farm_v2_task_snapshot(p_user,at_time,'ready');
 END IF;
 IF p_period IS NULL OR p_period NOT IN('daily','weekly') OR p_task IS NULL OR p_expected IS NULL THEN
  RETURN jsonb_build_object('status','invalid_claim');
 END IF;
 SELECT * INTO player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 -- Locking first prevents a request queued across a reset from claiming the wrong period.
 at_time:=clock_timestamp();
 period_key:=public.farm_v2_task_period(p_period,at_time);
 IF period_key<>p_expected THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'period_changed'); END IF;
 SELECT * INTO task FROM public.farm_v2_task_rows(p_user,p_period,period_key) t WHERE t.task_id=p_task;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid_claim'); END IF;
 IF task.claimed THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'already_claimed'); END IF;
 IF NOT task.available OR NOT task.complete THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'locked'); END IF;
 source_key:=p_period||':'||period_key::text||':'||p_task;
 receipt:=jsonb_build_object('item',task.item,'quantity',task.quantity);
 IF task.item='coins' THEN
   result:=public.core_wallet_apply_transaction(owner_id,task.quantity,'coin','credit',
     'farm-v2:task:'||p_user||':'||source_key,'farm_v2_task_reward',source_key,'farm_v2_task_reward',NULL);
   IF COALESCE(result->>'result_status','') NOT IN('created','duplicate') OR NULLIF(result#>>'{transaction,id}','') IS NULL THEN
     RAISE EXCEPTION 'FARM_TASK_WALLET_CREDIT_FAILED';
   END IF;
   receipt:=receipt||jsonb_build_object('transaction',result#>>'{transaction,id}');
 ELSIF task.item IN('farm_protection_1h','double_harvest','instant_harvest') THEN
   INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
   VALUES(p_user,task.item,task.quantity)
   ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=public.farm_v2_consumable_balances.quantity+excluded.quantity,updated_at=at_time
   WHERE public.farm_v2_consumable_balances.quantity<=2147483647-excluded.quantity;
   IF NOT FOUND THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'inventory_overflow'); END IF;
   INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
   VALUES(p_user,task.item,task.quantity,'farm_v2_task_reward',source_key);
 ELSE
   IF EXISTS(SELECT 1 FROM public.farm_v2_mutation m WHERE m.user_id=p_user
    AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
    AND m.wallet_transaction->'assetPlan' IS NOT NULL) THEN
    RETURN public.farm_v2_task_snapshot(p_user,at_time,'recovery_required');
   END IF;
   w:=player.warehouse_state;
   workshop:=COALESCE(w->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}');
   IF jsonb_typeof(w) IS DISTINCT FROM 'object' OR jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array'
    OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_TASK_INVALID_WORKSHOP'; END IF;
   IF task.item IN('spirit_sand','jade_marrow') THEN
     material:=CASE task.item WHEN 'spirit_sand' THEN '蘊靈砂' ELSE '九霄玉髓' END;
     IF COALESCE(workshop#>>ARRAY['materials',material],'') !~ '^[0-9]{1,10}$'
       OR (workshop#>>ARRAY['materials',material])::bigint>2147483647-task.quantity THEN
       RETURN public.farm_v2_task_snapshot(p_user,at_time,'inventory_overflow');
     END IF;
     amount:=(workshop#>>ARRAY['materials',material])::integer+task.quantity;
     workshop:=jsonb_set(workshop,ARRAY['materials',material],to_jsonb(amount));
   ELSIF task.item='random_yellow_pot' THEN
     pots:='[]';
     FOR i IN 1..task.quantity LOOP
       pots:=pots||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'species',1+floor(random()*6)::integer,
       'grade','黃','displayed',false,'acquiredAt',floor(extract(epoch FROM at_time)*1000)::bigint));
     END LOOP;
     workshop:=jsonb_set(workshop,'{pots}',(workshop->'pots')||pots);
     receipt:=receipt||jsonb_build_object('pots',pots);
   ELSE RAISE EXCEPTION 'FARM_TASK_UNKNOWN_REWARD'; END IF;
   UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',workshop),updated_at=at_time WHERE user_id=p_user;
 END IF;
 INSERT INTO public.farm_v2_task_claim(user_id,period,period_key,task_id,reward)
 VALUES(p_user,p_period,period_key,p_task,receipt);
 RETURN public.farm_v2_task_snapshot(p_user,at_time,'claimed');
END $function$;
COMMIT;
