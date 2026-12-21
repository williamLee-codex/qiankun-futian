-- 福田金幣收支完全歸福田 + 退款回原錢包（候選 migration 0010，NOT applied to any shared database）。
--
-- 1. 所有福田金幣扣款（購買、合成、解鎖）改由福田錢包扣；中央餘額不足不影響福田消費。
-- 2. 沖銷與退款回到「原扣款錢包」：原交易在福田帳本就退福田，在中央帳本就退中央。
--    歷史中央扣款絕不直接退入福田。
-- 3. 來源白名單改為明細表（coin_reward_sources / coin_charge_sources），
--    不再以 farm_reward_* 前綴放行。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'COIN_DEBIT_CANDIDATE_ON_ISOLATED_DB'; END IF;
 -- 以函式名 + 參數個數檢查，避免手寫簽章順序不一致。
 IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='farm_v2_bank' AND p.proname='post_coin' AND p.pronargs=6)
 OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='farm_v2_apply_wallet_transaction' AND p.pronargs=9)
 THEN RAISE EXCEPTION 'COIN_DEBIT_PREREQUISITE_MISSING'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS farm_v2_bank.coin_reward_sources(reason text PRIMARY KEY);
INSERT INTO farm_v2_bank.coin_reward_sources(reason) VALUES
 ('farm_crop_exchange'),('farm_mission_reward'),('farm_reward_daily_task'),('farm_reward_weekly_task'),
 ('farm_reward_signin'),('farm_reward_signin_makeup'),('farm_reward_signin_perfect'),
 ('farm_reward_newbie'),('farm_reward_first_purchase'),('farm_reward_tiandao'),('farm_reward_summit'),
 ('farm_reward_merit'),('farm_reward_tiangong'),('farm_reward_rank'),('farm_reward_chest'),
 ('farm_reward_event'),('farm_reward_mail'),('farm_reward_refund'),('farm_reward_compensation'),
 ('farm_reward_reclass'),('farm_reward_task_reward'),('farm_reward_pot_synthesis_refund')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS farm_v2_bank.coin_charge_sources(reason text PRIMARY KEY);
INSERT INTO farm_v2_bank.coin_charge_sources(reason) VALUES
 ('farm_seed_purchase'),('farm_pot_synthesis'),('farm_decor_purchase'),('farm_pet_food_purchase'),
 ('farm_pet_purchase'),('farm_formation_purchase'),('farm_v2_land_unlock')
ON CONFLICT DO NOTHING;

-- 中央來源 → 福田來源的明細對照；沒有對照就不放行。
CREATE TABLE IF NOT EXISTS farm_v2_bank.coin_reason_map(central_reason text PRIMARY KEY, farm_reason text NOT NULL);
INSERT INTO farm_v2_bank.coin_reason_map(central_reason,farm_reason) VALUES
('farm_v2_signin','farm_reward_signin'),
('farm_v2_signin_makeup','farm_reward_signin_makeup'),
('farm_v2_signin_perfect','farm_reward_signin_perfect'),
('farm_v2_compensation','farm_reward_compensation'),
('farm_v2_activity','farm_reward_daily_task'),
('farm_v2_crop_exchange','farm_crop_exchange'),
('farm_v2_chest','farm_reward_chest'),
('farm_v2_mail','farm_reward_mail'),
('farm_v2_task_reward','farm_reward_task_reward'),
('farm_v2_pot_synthesis','farm_reward_pot_synthesis_refund'),
('farm_v2_seed_purchase','farm_seed_purchase'),
('farm_v2_pot_purchase','farm_pot_synthesis'),
('farm_v2_decor_purchase','farm_decor_purchase'),
('farm_v2_pet_food_purchase','farm_pet_food_purchase'),
('farm_v2_pet_purchase','farm_pet_purchase'),
('farm_v2_formation_purchase','farm_formation_purchase'),
('farm_v2_land_unlock','farm_v2_land_unlock'),
('farm_pot_synthesis','farm_pot_synthesis'),
('farm_seed_purchase','farm_seed_purchase'),
('farm_decor_purchase','farm_decor_purchase'),
('farm_pet_food_purchase','farm_pet_food_purchase'),
('farm_pet_purchase','farm_pet_purchase'),
('farm_formation_purchase','farm_formation_purchase')
ON CONFLICT(central_reason) DO UPDATE SET farm_reason=EXCLUDED.farm_reason;

REVOKE ALL ON TABLE farm_v2_bank.coin_reward_sources,farm_v2_bank.coin_charge_sources,farm_v2_bank.coin_reason_map FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION farm_v2_bank.farm_reward_reason(p_central_reason text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT farm_reason FROM farm_v2_bank.coin_reason_map WHERE central_reason=p_central_reason;
$$;

-- 明細白名單；不是 farm_reward_* 前綴就放行。
CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin(p_user uuid,p_request text,p_amount integer,
  p_direction text,p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_amount IS NULL OR p_amount<=0
 OR p_direction IS NULL OR p_direction NOT IN ('credit','debit') OR p_reference IS NULL OR p_reason IS NULL
 OR (p_direction='credit' AND NOT EXISTS(SELECT 1 FROM farm_v2_bank.coin_reward_sources WHERE reason=p_reason))
 OR (p_direction='debit' AND NOT EXISTS(SELECT 1 FROM farm_v2_bank.coin_charge_sources WHERE reason=p_reason))
 THEN RAISE EXCEPTION 'INVALID_FARM_WALLET_OPERATION';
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

-- 退款回原錢包：原交易在哪個帳本就退哪個帳本。
CREATE OR REPLACE FUNCTION farm_v2_bank.refund_wallet_of(p_user uuid,p_original uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM farm_v2_bank.ledger WHERE user_id=p_user AND (id=p_original OR central_transaction_id=p_original)) THEN RETURN 'farm'; END IF;
 IF EXISTS (SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_user AND id=p_original) THEN RETURN 'central'; END IF;
 RAISE EXCEPTION 'REFUND_SOURCE_UNKNOWN';
END $$;

CREATE OR REPLACE FUNCTION farm_v2_bank.route_currency_reward(p_owner uuid,p_amount integer,p_currency text,
  p_direction text,p_key text,p_reason text,p_reference_id text,p_reference_type text,p_original uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; reason text; wallet text;
BEGIN
 IF p_currency IS DISTINCT FROM 'coin' THEN
  RETURN public.core_wallet_apply_transaction(p_owner,p_amount,p_currency,p_direction,p_key,
   p_reason,p_reference_id,p_reference_type,p_original);
 END IF;
 reason:=farm_v2_bank.farm_reward_reason(p_reason);
 IF reason IS NULL THEN RAISE EXCEPTION 'UNKNOWN_FARM_REWARD_SOURCE: %',p_reason; END IF;
 IF p_original IS NOT NULL THEN
  wallet:=farm_v2_bank.refund_wallet_of(p_owner,p_original);
  IF wallet='central' THEN
   RETURN public.core_wallet_apply_transaction(p_owner,p_amount,'coin',p_direction,p_key,
    p_reason,p_reference_id,p_reference_type,p_original);
  END IF;
 END IF;
 r:=farm_v2_bank.post_coin(p_owner,'central:'||p_key,p_amount,p_direction,reason,
  coalesce(p_reference_id,p_reference_type,''));
 RETURN jsonb_build_object('result_status',CASE WHEN (r->>'duplicate')::boolean THEN 'duplicate' ELSE 'created' END,
  'transaction',jsonb_build_object('id',r->'id','reversal_of',p_original),'coins',r->'coins','wallet','farm');
END $$;
REVOKE ALL ON FUNCTION farm_v2_bank.route_currency_reward(uuid,integer,text,text,text,text,text,text,uuid),farm_v2_bank.refund_wallet_of(uuid,uuid) FROM PUBLIC,anon,authenticated;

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
  -- 福田金幣只看福田餘額：中央不足不得阻擋福田內正常消費。
  IF v_cost>0 AND NOT EXISTS(SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_owner_id AND idempotency_key=v_key)
     AND NOT EXISTS(SELECT 1 FROM farm_v2_bank.ledger WHERE user_id=p_owner_id AND request_key='op:central:'||v_key)
     AND (CASE WHEN p_currency='coin'
          THEN coalesce((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=p_owner_id),0)
          ELSE (SELECT crystal_balance FROM public.core_wallets WHERE owner_id=p_owner_id) END)<v_cost THEN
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
COMMIT;
