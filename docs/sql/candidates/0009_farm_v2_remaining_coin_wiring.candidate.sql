-- 剩餘四項金幣接線：每週任務、作物販售、通用獎勵、沖銷（候選 migration 0009，NOT applied to any shared database）。
--
-- 作物販售、通用獎勵、沖銷都走同一個 dispatcher（farm_v2_apply_wallet_transaction）。
-- 本檔以 route_currency_reward 取代其中的中央呼叫：
--   * coin credit → 福田錢包（獎勵入帳）
--   * coin debit  → 維持原目標（購買扣款不動，避免改動已結案玩法）
--   * crystal     → 中央錢包（水晶機制不改）
-- 收據形狀與中央相同（含 transaction.reversal_of），下游判定不需要修改。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'COIN_WIRING_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='farm_v2_bank' AND p.proname='post_coin' AND p.pronargs=6)
 OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='farm_v2_apply_wallet_transaction' AND p.pronargs=9)
 THEN RAISE EXCEPTION 'COIN_WIRING_PREREQUISITE_MISSING'; END IF;
END $guard$;

-- post_coin 的來源改為明細白名單（不是前綴），未知來源 fail closed。0010 會改成資料表版本。
CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin(p_user uuid,p_request text,p_amount integer,
  p_direction text,p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_amount IS NULL OR p_amount<=0
 OR p_direction IS NULL OR p_direction NOT IN ('credit','debit') OR p_reference IS NULL OR p_reason IS NULL
 OR NOT ((p_direction='debit' AND p_reason IN ('farm_seed_purchase','farm_pot_synthesis','farm_decor_purchase','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_v2_land_unlock'))
 OR (p_direction='credit' AND p_reason NOT IN ('farm_crop_exchange','farm_mission_reward',
   'farm_reward_daily_task','farm_reward_weekly_task','farm_reward_signin','farm_reward_signin_makeup',
   'farm_reward_signin_perfect','farm_reward_newbie','farm_reward_first_purchase','farm_reward_tiandao',
   'farm_reward_summit','farm_reward_merit','farm_reward_tiangong','farm_reward_rank',
   'farm_reward_chest','farm_reward_event','farm_reward_mail','farm_reward_refund',
   'farm_reward_compensation','farm_reward_reclass','farm_reward_task_reward',
   'farm_reward_pot_synthesis_refund'))) THEN
 RAISE EXCEPTION 'INVALID_FARM_WALLET_OPERATION';
 END IF;
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 SELECT * INTO w FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='op:'||p_request;
 IF FOUND THEN
  IF (e.amount,e.direction,e.reason,e.reference) IS DISTINCT FROM (p_amount,p_direction,p_reason,p_reference) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('id',e.id,'duplicate',true,'coins',w.balance);
 END IF;
 IF p_direction='debit' AND w.balance<p_amount THEN RAISE EXCEPTION 'FARM_COIN_INSUFFICIENT'; END IF;
 IF p_direction='credit' AND w.balance::bigint+p_amount>2147483647 THEN RAISE EXCEPTION 'FARM_COIN_BALANCE_LIMIT'; END IF;
 UPDATE farm_v2_bank.wallets SET balance=balance+CASE WHEN p_direction='credit' THEN p_amount ELSE -p_amount END,updated_at=now() WHERE user_id=p_user RETURNING * INTO w;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference) VALUES(p_user,'op:'||p_request,p_amount,p_direction,p_reason,p_reference) RETURNING * INTO e;
 RETURN jsonb_build_object('id',e.id,'duplicate',false,'coins',w.balance);
END $$;

CREATE OR REPLACE FUNCTION farm_v2_bank.route_currency_reward(p_owner uuid,p_amount integer,p_currency text,
  p_direction text,p_key text,p_reason text,p_reference_id text,p_reference_type text,p_original uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; reason text;
BEGIN
 IF p_currency IS DISTINCT FROM 'coin' OR p_direction IS DISTINCT FROM 'credit' THEN
  RETURN public.core_wallet_apply_transaction(p_owner,p_amount,p_currency,p_direction,p_key,
   p_reason,p_reference_id,p_reference_type,p_original);
 END IF;
 reason:='farm_reward_'||regexp_replace(coalesce(p_reason,''),'^farm_v2_','');
 r:=farm_v2_bank.post_coin(p_owner,'central:'||p_key,p_amount,'credit',reason,
  coalesce(p_reference_id,p_reference_type,''));
 RETURN jsonb_build_object('result_status',CASE WHEN (r->>'duplicate')::boolean THEN 'duplicate' ELSE 'created' END,
  'transaction',jsonb_build_object('id',r->'id','reversal_of',p_original),'coins',r->'coins','wallet','farm');
END $$;
REVOKE ALL ON FUNCTION farm_v2_bank.route_currency_reward(uuid,integer,text,text,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.farm_v2_apply_wallet_transaction(
  p_owner_id uuid, p_request_id text, p_amount integer, p_currency text,
  p_direction text, p_reason text, p_reference_id text, p_reference_type text,
  p_original_transaction_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_key text;
  v_original public.core_wallet_ledger;
  v_land integer;
  v_quantity bigint;
  v_unit integer;
  v_reward integer;
  v_result jsonb;
  v_contract jsonb;
  v_cost integer := 0;
BEGIN
  IF p_owner_id IS NULL OR p_request_id IS NULL
     OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_amount IS NULL OR p_amount <= 0 OR p_currency IS NULL
     OR p_direction IS NULL OR p_reason IS NULL
     OR p_reference_id IS NULL OR p_reference_type IS NULL THEN
    RETURN jsonb_build_object('result_status','invalid');
  END IF;
  -- Shared owner lock serializes first requests, duplicate probes, reversals,
  -- and primary retries. Core's own row lock still protects all other writers.
  PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:' || p_owner_id::text, 0));
  v_key := 'farm-v2:' || p_request_id || ':primary';
  IF p_reason<>'farm_wallet_compensation' AND EXISTS(SELECT 1 FROM public.farm_v2_wallet_closures WHERE user_id=p_owner_id AND request_id=p_request_id) THEN RETURN jsonb_build_object('result_status','compensated'); END IF;

  IF p_reason = 'farm_wallet_compensation' THEN
    SELECT * INTO v_original FROM public.core_wallet_ledger
      WHERE id=p_original_transaction_id AND owner_id=p_owner_id
        AND idempotency_key=v_key AND reversal_of IS NULL;
    IF NOT FOUND OR v_original.reason NOT IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase')
      OR p_reference_type <> 'farm_wallet_compensation' OR p_reference_id <> p_request_id
      OR p_amount <> v_original.amount OR p_currency <> v_original.currency
      OR p_direction <> (CASE v_original.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END) THEN
      RETURN jsonb_build_object('result_status','invalid');
    END IF;
    v_key := 'farm-v2:' || p_request_id || ':compensation';
  ELSE
    IF p_reason IN ('farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase') THEN
      v_contract := public.farm_v2_workshop_wallet_contract(p_reason,p_reference_id);
      IF v_contract IS NULL OR p_original_transaction_id IS NOT NULL OR p_currency<>(v_contract->>'currency')
        OR p_reference_type<>p_reason OR p_amount<>abs((v_contract->>'cost')::integer-(v_contract->>'reward')::integer)
        OR p_direction<>(CASE WHEN (v_contract->>'cost')::integer>(v_contract->>'reward')::integer THEN 'debit' ELSE 'credit' END)
      THEN RETURN jsonb_build_object('result_status','invalid'); END IF;
      v_cost := (v_contract->>'cost')::integer;
    ELSE
    IF p_original_transaction_id IS NOT NULL OR p_reference_id !~ '^[1-6]:[1-9][0-9]{0,9}$' THEN
      RETURN jsonb_build_object('result_status','invalid');
    END IF;
    v_land := split_part(p_reference_id, ':', 1)::integer;
    v_quantity := split_part(p_reference_id, ':', 2)::bigint;
    IF v_quantity > 2147483647 THEN RETURN jsonb_build_object('result_status','invalid'); END IF;
    IF p_reason = 'farm_seed_purchase' THEN
      IF p_reference_type <> 'farm_seed_pack' OR p_currency <> 'coin' OR p_direction <> 'debit'
         OR v_land=6 OR p_amount <> v_quantity THEN
        RETURN jsonb_build_object('result_status','invalid');
      END IF;
    ELSIF p_reason IN ('farm_crop_exchange','farm_crop_reward') THEN
      v_unit := CASE v_land WHEN 1 THEN 5 WHEN 2 THEN 2 ELSE 1 END;
      v_reward := CASE v_land WHEN 4 THEN 2 WHEN 5 THEN 4 ELSE 1 END;
      IF p_reference_type <> p_reason OR p_direction <> 'credit'
        OR p_currency <> (CASE v_land WHEN 6 THEN 'crystal' ELSE 'coin' END)
        OR v_quantity % v_unit <> 0 OR p_amount::bigint <> (v_quantity / v_unit) * v_reward THEN
        RETURN jsonb_build_object('result_status','invalid');
      END IF;
    ELSE RETURN jsonb_build_object('result_status','invalid');
    END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_owner_id
      AND idempotency_key='farm-v2:' || p_request_id || ':compensation') THEN
      RETURN jsonb_build_object('result_status','compensated');
    END IF;
  END IF;
  -- Check lifecycle under the same row lock used by Core's balance mutation.
  -- A suspension committed while Core waits must not admit a new Farm effect.
  -- An absent row cannot be locked. Core creation must finish before checking
  -- lifecycle, including a concurrent creator committing a suspended wallet.
  PERFORM public.core_wallet_get_or_create(p_owner_id);
  PERFORM 1 FROM public.core_wallets WHERE owner_id=p_owner_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.core_wallets WHERE owner_id=p_owner_id AND status <> 'active') THEN
    RETURN jsonb_build_object('result_status','wallet_not_active');
  END IF;
  -- Net posting is atomic; gross cost must still be affordable before the reward.
  -- Duplicate retries bypass affordability and retain Core payload validation.
  IF v_cost>0 AND NOT EXISTS(SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_owner_id AND idempotency_key=v_key)
     AND (SELECT CASE p_currency WHEN 'coin' THEN coin_balance ELSE crystal_balance END FROM public.core_wallets WHERE owner_id=p_owner_id)<v_cost THEN
    RETURN jsonb_build_object('result_status','insufficient_funds');
  END IF;
  v_result := farm_v2_bank.route_currency_reward(p_owner_id, p_amount, p_currency,
    p_direction, v_key, p_reason, p_reference_id, p_reference_type, p_original_transaction_id);
  -- Core duplicate matching does not promise reversal identity. Farm does.
  IF v_result->>'result_status' IN ('created','duplicate')
     AND v_result->'transaction'->>'reversal_of' IS DISTINCT FROM p_original_transaction_id::text THEN
    RAISE EXCEPTION 'FARM_WALLET_RESULT_CONFLICT';
  END IF;
  RETURN v_result;
END;
$fn$;

CREATE OR REPLACE FUNCTION farm_v2_rewards.recurring_tasks(p_user text,p_period text DEFAULT NULL,p_task text DEFAULT NULL,p_expected date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
   result:=farm_v2_bank.apply_coin_reward(owner_id,task.quantity,'farm-v2:task:'||p_user||':'||source_key,'farm_v2_task_reward',source_key,'farm_v2_task_reward');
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
END $$;

CREATE OR REPLACE FUNCTION public.farm_v2_operator_wallet_reconcile(p_user_id uuid,p_request_id text,p_mode text,p_case_id text,p_actor text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_entries jsonb; v_original public.core_wallet_ledger; v_count integer; v_result jsonb; v_land integer; v_qty bigint; v_unit integer; v_reward integer;
BEGIN
 IF p_user_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_mode IS NULL OR p_mode NOT IN ('inspect','compensate','cancel') OR nullif(btrim(p_case_id),'') IS NULL OR nullif(btrim(p_actor),'') IS NULL OR nullif(btrim(p_evidence),'') IS NULL THEN RAISE EXCEPTION 'INVALID_RECONCILIATION'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_user_id::text,0));
 SELECT count(*),coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) INTO v_count,v_entries FROM public.core_wallet_ledger l WHERE owner_id=p_user_id AND reversal_of IS NULL AND reason IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase')
 AND idempotency_key IN ('farm-v2:'||p_request_id||':primary','farm-v2:'||p_request_id||':primary:debit:coin','farm-v2:'||p_request_id||':primary:credit:coin','farm-v2:'||p_request_id||':primary:credit:crystal');
 IF p_mode='inspect' THEN RETURN jsonb_build_object('primary',v_entries,'compensation',(SELECT to_jsonb(l) FROM public.core_wallet_ledger l WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':compensation'),'closure',(SELECT to_jsonb(c) FROM public.farm_v2_wallet_closures c WHERE user_id=p_user_id AND request_id=p_request_id)); END IF;
 IF v_count>1 OR (p_mode='cancel' AND v_count<>0) OR (p_mode='compensate' AND v_count<>1) THEN RAISE EXCEPTION 'RECONCILIATION_EVIDENCE_CONFLICT'; END IF;
 IF p_mode='cancel' THEN
  INSERT INTO public.farm_v2_wallet_closures VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,'CANCELED',now()) ON CONFLICT(user_id,request_id) DO NOTHING;
  v_result:=jsonb_build_object('result_status','canceled');
 ELSE
  SELECT * INTO v_original FROM public.core_wallet_ledger WHERE id=(v_entries->0->>'id')::uuid;
  IF v_original.reason IN ('farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase') THEN
   v_result:=public.farm_v2_workshop_wallet_contract(v_original.reason,v_original.reference_id);
   IF v_result IS NULL OR v_original.currency<>(v_result->>'currency') OR v_original.reference_type<>v_original.reason
     OR v_original.amount<>abs((v_result->>'cost')::integer-(v_result->>'reward')::integer)
     OR v_original.direction<>(CASE WHEN (v_result->>'cost')::integer>(v_result->>'reward')::integer THEN 'debit' ELSE 'credit' END)
   THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  ELSE
  IF v_original.reference_id !~ '^[1-6]:[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  v_land:=split_part(v_original.reference_id,':',1)::integer; v_qty:=split_part(v_original.reference_id,':',2)::bigint;
  IF v_original.reason='farm_seed_purchase' THEN
   IF v_land=6 OR v_original.currency<>'coin' OR v_original.direction<>'debit' OR v_original.reference_type<>'farm_seed_pack' OR v_original.amount<>v_qty THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  ELSE
   v_unit:=CASE v_land WHEN 1 THEN 5 WHEN 2 THEN 2 ELSE 1 END; v_reward:=CASE v_land WHEN 4 THEN 2 WHEN 5 THEN 4 ELSE 1 END;
   IF v_original.direction<>'credit' OR v_original.reference_type<>v_original.reason OR v_original.currency<>(CASE v_land WHEN 6 THEN 'crystal' ELSE 'coin' END) OR v_qty%v_unit<>0 OR v_original.amount::bigint<>(v_qty/v_unit)*v_reward THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  END IF;
  END IF;
  PERFORM 1 FROM public.core_wallets WHERE owner_id=p_user_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id=p_user_id AND status<>'active') AND NOT EXISTS(SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':compensation') THEN
   v_result:=jsonb_build_object('result_status','wallet_not_active');
  ELSE
  v_result:=farm_v2_bank.route_currency_reward(p_user_id,v_original.amount,v_original.currency,CASE v_original.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END,
    'farm-v2:'||p_request_id||':compensation','farm_wallet_compensation',p_request_id,'farm_wallet_compensation',v_original.id);
  END IF;
  IF v_result->>'result_status' IN ('created','duplicate') THEN
   IF v_result->'transaction'->>'reversal_of' IS DISTINCT FROM v_original.id::text THEN RAISE EXCEPTION 'RECONCILIATION_EVIDENCE_CONFLICT'; END IF;
   INSERT INTO public.farm_v2_wallet_closures VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,'COMPENSATED',now()) ON CONFLICT(user_id,request_id) DO NOTHING;
  END IF;
 END IF;
 INSERT INTO public.farm_v2_wallet_reconciliation_audit(user_id,request_id,case_id,actor,evidence,result_status) VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,v_result->>'result_status');
 RETURN v_result;
END;
$fn$;
COMMIT;
