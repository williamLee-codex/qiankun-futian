-- 金幣轉換修復 + 跨錢包原子性（候選 migration 0007，NOT applied to any shared database）。
--
-- 根因：舊版 transfer 只在中央回 'created' 時才寫福田帳；重送回 'duplicate' 就 RAISE，
-- 於是中央已扣、福田未入、本地沒有收據，介面永久鎖死。
--
-- 本版四個要點：
--   1. 先認領既有中央收據，再談餘額：歷史已扣款的交易不會被餘額檢查攔下。
--   2. 沒有 transfer_intents 的歷史交易，只要中央有收據就是 recoverable，不得判 unknown。
--   3. transfer 與 settle_transfer 使用同一鎖序：福田錢包 → 中央錢包 → intent。
--   4. 失敗狀態以「寫入後 RETURN」表達，不用 RAISE，避免 failed 被例外一併回滾；
--      只有輸入不合法（沒有狀態要保留）才 RAISE。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'TRANSFER_FIX_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF to_regprocedure('farm_v2_bank.transfer(uuid,text,text,integer)') IS NULL
 OR to_regclass('public.core_wallet_ledger') IS NULL
 THEN RAISE EXCEPTION 'TRANSFER_FIX_PREREQUISITE_MISSING'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS farm_v2_bank.transfer_intents(
  user_id uuid NOT NULL,
  request_key text NOT NULL,
  direction text NOT NULL CHECK(direction IN ('in','out')),
  amount integer NOT NULL CHECK(amount>0),
  status text NOT NULL CHECK(status IN ('pending','settled','failed')),
  core_transaction_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,request_key)
);
ALTER TABLE farm_v2_bank.transfer_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_bank.transfer_intents FROM PUBLIC,anon,authenticated;

-- Shared lock order for every path that moves coins across the two ledgers.
CREATE OR REPLACE FUNCTION farm_v2_bank.lock_transfer_rows(p_user uuid,p_request text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 PERFORM 1 FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
 PERFORM public.core_wallet_get_or_create(p_user);
 PERFORM 1 FROM public.core_wallets WHERE owner_id=p_user FOR UPDATE;
 -- The intent is created by the caller that knows amount and direction; locking a
 -- missing row is a no-op and must not fabricate one.
 PERFORM 1 FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request FOR UPDATE;
END $$;

CREATE OR REPLACE FUNCTION farm_v2_bank.transfer(p_user uuid,p_request text,p_direction text,p_amount integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger; c public.core_wallets; receipt jsonb;
 local_direction text; core_id uuid; intent farm_v2_bank.transfer_intents; l public.core_wallet_ledger;
 failure text;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_direction IS NULL
 OR p_direction NOT IN ('in','out') OR p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'INVALID_FARM_TRANSFER'; END IF;
 IF NOT public.farm_v2_identity_active(p_user) THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
 local_direction:=CASE WHEN p_direction='in' THEN 'credit' ELSE 'debit' END;
 PERFORM farm_v2_bank.lock_transfer_rows(p_user,p_request);
 SELECT * INTO w FROM farm_v2_bank.wallets WHERE user_id=p_user;
 SELECT * INTO c FROM public.core_wallets WHERE owner_id=p_user;
 SELECT * INTO intent FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request;

 -- Already settled: answer from the stored receipt, never move coins twice.
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='transfer:'||p_request;
 IF FOUND THEN
  IF (e.amount,e.direction,e.reason) IS DISTINCT FROM (p_amount,local_direction,'transfer_'||p_direction) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('duplicate',true,'transferId',e.id,'settled',true,'locked',false);
 END IF;
 IF intent.user_id IS NOT NULL AND (intent.amount,intent.direction) IS DISTINCT FROM (p_amount,p_direction) THEN
  RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
 INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status)
 VALUES(p_user,p_request,p_direction,p_amount,'pending')
 ON CONFLICT(user_id,request_key) DO UPDATE SET direction=EXCLUDED.direction,amount=EXCLUDED.amount,
  status='pending',updated_at=now();

 -- Adopt an existing central receipt before any affordability test: a retry of a
 -- transfer that already debited central must never be refused for lack of funds.
 SELECT id INTO core_id FROM public.core_wallet_ledger
  WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 IF core_id IS NOT NULL THEN
  SELECT * INTO l FROM public.core_wallet_ledger WHERE id=core_id;
  IF l.amount IS DISTINCT FROM p_amount OR l.currency IS DISTINCT FROM 'coin'
   OR l.direction IS DISTINCT FROM (CASE WHEN p_direction='in' THEN 'debit' ELSE 'credit' END)
  THEN RAISE EXCEPTION 'FARM_TRANSFER_RECEIPT_MISMATCH'; END IF;
 ELSE
  IF c.status IS DISTINCT FROM 'active' THEN failure:='wallet_not_active';
  ELSIF p_direction='out' AND w.balance<p_amount THEN failure:='farm_insufficient';
  ELSIF p_direction='in' AND c.coin_balance<p_amount THEN failure:='central_insufficient';
  ELSIF (p_direction='in' AND w.balance::bigint+p_amount>2147483647)
     OR (p_direction='out' AND c.coin_balance::bigint+p_amount>2147483647) THEN failure:='balance_limit';
  END IF;
  IF failure IS NOT NULL THEN
   -- Return instead of RAISE so the failed intent commits with the answer.
   UPDATE farm_v2_bank.transfer_intents
    SET status='failed',detail=jsonb_build_object('reason',failure),updated_at=now()
    WHERE user_id=p_user AND request_key=p_request;
   RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object(
     'duplicate',false,'settled',false,'locked',false,'status','failed','reason',failure);
  END IF;
  receipt:=public.core_wallet_apply_transaction(p_user,p_amount,'coin',
   CASE WHEN p_direction='in' THEN 'debit' ELSE 'credit' END,
   'farm-v2-transfer:'||p_request,'farm_manual_transfer_'||p_direction,p_request,'farm_manual_transfer',NULL);
  core_id:=nullif(receipt#>>'{transaction,id}','')::uuid;
  IF core_id IS NULL THEN
   UPDATE farm_v2_bank.transfer_intents
    SET detail=jsonb_build_object('reason','core_unconfirmed','core_status',receipt->>'result_status'),updated_at=now()
    WHERE user_id=p_user AND request_key=p_request;
   RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object(
     'duplicate',false,'settled',false,'locked',true,'status','pending');
  END IF;
  SELECT * INTO l FROM public.core_wallet_ledger WHERE id=core_id;
  IF l.owner_id IS DISTINCT FROM p_user OR l.amount IS DISTINCT FROM p_amount
   OR l.currency IS DISTINCT FROM 'coin'
   OR l.direction IS DISTINCT FROM (CASE WHEN p_direction='in' THEN 'debit' ELSE 'credit' END)
  THEN RAISE EXCEPTION 'FARM_TRANSFER_RECEIPT_MISMATCH'; END IF;
 END IF;

 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,central_transaction_id)
 VALUES(p_user,'transfer:'||p_request,p_amount,local_direction,'transfer_'||p_direction,p_request,core_id)
 RETURNING * INTO e;
 UPDATE farm_v2_bank.wallets
  SET balance=balance+CASE WHEN local_direction='credit' THEN p_amount ELSE -p_amount END,updated_at=now()
  WHERE user_id=p_user;
 UPDATE farm_v2_bank.transfer_intents
  SET status='settled',core_transaction_id=core_id,detail=detail||jsonb_build_object('adopted',true),updated_at=now()
  WHERE user_id=p_user AND request_key=p_request;
 RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('duplicate',false,'transferId',e.id,'settled',true,'locked',false);
END $$;

-- UI unlock reads this. It never clears client state and never force-unlocks.
CREATE OR REPLACE FUNCTION farm_v2_bank.transfer_status(p_user uuid,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e farm_v2_bank.ledger; i farm_v2_bank.transfer_intents; core_id uuid; has_intent boolean:=false;
BEGIN
 IF p_user IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'INVALID_FARM_TRANSFER'; END IF;
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='transfer:'||p_request;
 IF FOUND THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','settled','locked',false,'transferId',e.id);
 END IF;
 SELECT * INTO i FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request;
 has_intent:=FOUND;
 IF has_intent AND i.status='failed' THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','failed','locked',false,'reason',i.detail->>'reason');
 END IF;
 -- A central receipt alone is enough to be recoverable: pre-0007 transfers have no intent.
 SELECT id INTO core_id FROM public.core_wallet_ledger
  WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 IF core_id IS NOT NULL THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','recoverable','locked',true,
   'coreTransactionId',core_id);
 END IF;
 IF has_intent THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','pending','locked',true);
 END IF;
 RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','unknown','locked',false);
END $$;

-- Recovery entry point for timeouts, dropped connections and unconfirmed transfers.
-- Same lock order as transfer so the two paths cannot deadlock.
CREATE OR REPLACE FUNCTION farm_v2_bank.settle_transfer(p_user uuid,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i farm_v2_bank.transfer_intents; core_id uuid; e farm_v2_bank.ledger; l public.core_wallet_ledger;
 local_direction text; amount integer; direction text;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN RAISE EXCEPTION 'INVALID_FARM_TRANSFER'; END IF;
 IF NOT public.farm_v2_identity_active(p_user) THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
 PERFORM farm_v2_bank.lock_transfer_rows(p_user,p_request);
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='transfer:'||p_request;
 IF FOUND THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 SELECT * INTO i FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request;
 IF FOUND THEN amount:=i.amount; direction:=i.direction;
 ELSE
  -- Historical transfer with no intent: rebuild the intent from the central receipt.
  SELECT * INTO l FROM public.core_wallet_ledger
   WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
  IF NOT FOUND THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
  IF l.currency IS DISTINCT FROM 'coin' OR l.direction NOT IN ('debit','credit') THEN
   RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
  amount:=l.amount; direction:=CASE WHEN l.direction='debit' THEN 'in' ELSE 'out' END;
  INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status,detail)
  VALUES(p_user,p_request,direction,amount,'pending',jsonb_build_object('reason','rebuilt_from_core'))
  ON CONFLICT(user_id,request_key) DO NOTHING;
  SELECT * INTO i FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request;
 END IF;
 IF i.status='failed' THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 SELECT id INTO core_id FROM public.core_wallet_ledger
  WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 IF core_id IS NULL THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 SELECT * INTO l FROM public.core_wallet_ledger WHERE id=core_id;
 local_direction:=CASE WHEN direction='in' THEN 'credit' ELSE 'debit' END;
 IF l.owner_id IS DISTINCT FROM p_user OR l.amount IS DISTINCT FROM amount
  OR l.currency IS DISTINCT FROM 'coin'
  OR l.direction IS DISTINCT FROM (CASE WHEN direction='in' THEN 'debit' ELSE 'credit' END)
 THEN RAISE EXCEPTION 'FARM_TRANSFER_RECEIPT_MISMATCH'; END IF;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,central_transaction_id)
 VALUES(p_user,'transfer:'||p_request,amount,local_direction,'transfer_'||direction,p_request,core_id)
 ON CONFLICT(user_id,request_key) DO NOTHING
 RETURNING * INTO e;
 IF e.id IS NOT NULL THEN
  UPDATE farm_v2_bank.wallets
   SET balance=balance+CASE WHEN local_direction='credit' THEN amount ELSE -amount END,updated_at=now()
   WHERE user_id=p_user;
 END IF;
 UPDATE farm_v2_bank.transfer_intents SET status='settled',core_transaction_id=core_id,updated_at=now()
  WHERE user_id=p_user AND request_key=p_request;
 RETURN farm_v2_bank.transfer_status(p_user,p_request);
END $$;

REVOKE ALL ON FUNCTION farm_v2_bank.lock_transfer_rows(uuid,text),farm_v2_bank.transfer_status(uuid,text),farm_v2_bank.settle_transfer(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION farm_v2_bank.transfer_status(uuid,text),farm_v2_bank.settle_transfer(uuid,text) TO farm_v2_runtime;
COMMIT;
