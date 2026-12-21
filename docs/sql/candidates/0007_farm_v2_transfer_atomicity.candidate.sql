-- 金幣轉換修復 + 跨錢包原子性（候選 migration 0007，NOT applied to any shared database）。
--
-- 根因：farm_v2_bank.transfer 只在 core_wallet_apply_transaction 回 'created' 時才寫福田帳。
-- 重送時中央已入帳、回 'duplicate'，函式直接 RAISE FARM_TRANSFER_RECONCILIATION_REQUIRED，
-- 於是中央已扣、福田未入、本地帳本沒有列 → 介面鎖死且每次重試都失敗（10 金幣卡住的成因）。
-- 本檔不修改中央錢包核心，只修正福田這一側的判定與補救。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'TRANSFER_FIX_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF to_regprocedure('farm_v2_bank.transfer(uuid,text,text,integer)') IS NULL
 OR to_regclass('public.core_wallet_ledger') IS NULL
 THEN RAISE EXCEPTION 'TRANSFER_FIX_PREREQUISITE_MISSING'; END IF;
END $guard$;

-- In-flight record so a timeout or a dropped connection is observable instead of lost.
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

CREATE OR REPLACE FUNCTION farm_v2_bank.transfer(p_user uuid,p_request text,p_direction text,p_amount integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger; c public.core_wallets; receipt jsonb;
 local_direction text; core_id uuid; intent farm_v2_bank.transfer_intents; l public.core_wallet_ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_direction IS NULL
 OR p_direction NOT IN ('in','out') OR p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'INVALID_FARM_TRANSFER'; END IF;
 IF NOT public.farm_v2_identity_active(p_user) THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 SELECT * INTO w FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
 local_direction:=CASE WHEN p_direction='in' THEN 'credit' ELSE 'debit' END;

 -- Already settled: return the stored answer, never move coins twice.
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='transfer:'||p_request;
 IF FOUND THEN
  IF (e.amount,e.direction,e.reason) IS DISTINCT FROM (p_amount,local_direction,'transfer_'||p_direction) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('duplicate',true,'transferId',e.id,'settled',true);
 END IF;

 -- Record the intent before touching either ledger so a crash is recoverable.
 INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status)
 VALUES(p_user,p_request,p_direction,p_amount,'pending')
 ON CONFLICT(user_id,request_key) DO UPDATE SET updated_at=now()
 RETURNING * INTO intent;
 IF (intent.amount,intent.direction) IS DISTINCT FROM (p_amount,p_direction) THEN RAISE EXCEPTION 'FARM_WALLET_INTENT_MISMATCH'; END IF;

 PERFORM public.core_wallet_get_or_create(p_user);
 SELECT * INTO c FROM public.core_wallets WHERE owner_id=p_user FOR UPDATE;
 IF c.status IS DISTINCT FROM 'active' THEN
  UPDATE farm_v2_bank.transfer_intents SET status='failed',detail=jsonb_build_object('reason','wallet_not_active'),updated_at=now()
   WHERE user_id=p_user AND request_key=p_request;
  RAISE EXCEPTION 'WALLET_NOT_ACTIVE';
 END IF;
 IF p_direction='out' AND w.balance<p_amount THEN
  UPDATE farm_v2_bank.transfer_intents SET status='failed',detail=jsonb_build_object('reason','farm_insufficient'),updated_at=now()
   WHERE user_id=p_user AND request_key=p_request;
  RAISE EXCEPTION 'FARM_COIN_INSUFFICIENT';
 END IF;
 IF p_direction='in' AND c.coin_balance<p_amount THEN
  UPDATE farm_v2_bank.transfer_intents SET status='failed',detail=jsonb_build_object('reason','central_insufficient'),updated_at=now()
   WHERE user_id=p_user AND request_key=p_request;
  RAISE EXCEPTION 'INSUFFICIENT_FUNDS';
 END IF;
 IF (p_direction='in' AND w.balance::bigint+p_amount>2147483647) OR (p_direction='out' AND c.coin_balance::bigint+p_amount>2147483647) THEN
  UPDATE farm_v2_bank.transfer_intents SET status='failed',detail=jsonb_build_object('reason','balance_limit'),updated_at=now()
   WHERE user_id=p_user AND request_key=p_request;
  RAISE EXCEPTION 'FARM_COIN_BALANCE_LIMIT';
 END IF;

 -- The central call is idempotent by key. 'duplicate' means the money already moved
 -- (this retry, or an earlier attempt that died before the farm side) and must be adopted.
 receipt:=public.core_wallet_apply_transaction(p_user,p_amount,'coin',
  CASE WHEN p_direction='in' THEN 'debit' ELSE 'credit' END,
  'farm-v2-transfer:'||p_request,'farm_manual_transfer_'||p_direction,p_request,'farm_manual_transfer',NULL);
 core_id:=nullif(receipt#>>'{transaction,id}','')::uuid;
 IF core_id IS NULL THEN
  SELECT id INTO core_id FROM public.core_wallet_ledger
   WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 END IF;
 IF core_id IS NOT NULL THEN
  -- The adopted receipt must be this account, this amount, this direction.
  SELECT * INTO l FROM public.core_wallet_ledger WHERE id=core_id;
  IF l.owner_id IS DISTINCT FROM p_user OR l.amount IS DISTINCT FROM p_amount
   OR l.currency IS DISTINCT FROM 'coin'
   OR l.direction IS DISTINCT FROM (CASE WHEN p_direction='in' THEN 'debit' ELSE 'credit' END)
  THEN RAISE EXCEPTION 'FARM_TRANSFER_RECEIPT_MISMATCH'; END IF;
 END IF;
 IF core_id IS NULL THEN
  -- Nothing was written centrally; the intent stays pending and retry is safe.
  UPDATE farm_v2_bank.transfer_intents
   SET detail=jsonb_build_object('reason','core_unconfirmed','core_status',receipt->>'result_status'),updated_at=now()
   WHERE user_id=p_user AND request_key=p_request;
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('duplicate',false,'settled',false,'status','unconfirmed');
 END IF;

 -- Farm side moves exactly once: the ledger key is unique and written before the balance.
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,central_transaction_id)
 VALUES(p_user,'transfer:'||p_request,p_amount,local_direction,'transfer_'||p_direction,p_request,core_id)
 RETURNING * INTO e;
 UPDATE farm_v2_bank.wallets
  SET balance=balance+CASE WHEN local_direction='credit' THEN p_amount ELSE -p_amount END,updated_at=now()
  WHERE user_id=p_user;
 UPDATE farm_v2_bank.transfer_intents
  SET status='settled',core_transaction_id=core_id,detail=detail||jsonb_build_object('core_status',receipt->>'result_status'),updated_at=now()
  WHERE user_id=p_user AND request_key=p_request;
 RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('duplicate',false,'transferId',e.id,'settled',true);
END $$;

-- UI unlock reads this; it never clears client state or force-unlocks.
CREATE OR REPLACE FUNCTION farm_v2_bank.transfer_status(p_user uuid,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e farm_v2_bank.ledger; i farm_v2_bank.transfer_intents; core_id uuid;
BEGIN
 IF p_user IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'INVALID_FARM_TRANSFER'; END IF;
 SELECT * INTO e FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key='transfer:'||p_request;
 IF FOUND THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','settled','locked',false,'transferId',e.id);
 END IF;
 SELECT * INTO i FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request;
 IF NOT FOUND THEN RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','unknown','locked',false); END IF;
 IF i.status='failed' THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','failed','locked',false,'reason',i.detail->>'reason');
 END IF;
 -- Pending: adopt a central transaction that already exists instead of leaving it stuck.
 SELECT id INTO core_id FROM public.core_wallet_ledger
  WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 IF core_id IS NULL THEN
  RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','pending','locked',true);
 END IF;
 RETURN farm_v2_bank.read_balances(p_user)||jsonb_build_object('status','recoverable','locked',true,
  'coreTransactionId',core_id);
END $$;

-- Recovery entry point for timeouts, dropped connections and unconfirmed transfers.
CREATE OR REPLACE FUNCTION farm_v2_bank.settle_transfer(p_user uuid,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i farm_v2_bank.transfer_intents; core_id uuid; e farm_v2_bank.ledger; l public.core_wallet_ledger;
BEGIN
 SELECT * INTO i FROM farm_v2_bank.transfer_intents WHERE user_id=p_user AND request_key=p_request FOR UPDATE;
 IF NOT FOUND THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 IF i.status='settled' THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 SELECT id INTO core_id FROM public.core_wallet_ledger
  WHERE owner_id=p_user AND idempotency_key='farm-v2-transfer:'||p_request;
 IF core_id IS NULL THEN RETURN farm_v2_bank.transfer_status(p_user,p_request); END IF;
 SELECT * INTO l FROM public.core_wallet_ledger WHERE id=core_id;
 IF l.owner_id IS DISTINCT FROM p_user OR l.amount IS DISTINCT FROM i.amount
  OR l.currency IS DISTINCT FROM 'coin'
  OR l.direction IS DISTINCT FROM (CASE WHEN i.direction='in' THEN 'debit' ELSE 'credit' END)
 THEN RAISE EXCEPTION 'FARM_TRANSFER_RECEIPT_MISMATCH'; END IF;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,central_transaction_id)
 VALUES(p_user,'transfer:'||p_request,i.amount,CASE WHEN i.direction='in' THEN 'credit' ELSE 'debit' END,
   'transfer_'||i.direction,p_request,core_id)
 ON CONFLICT(user_id,request_key) DO NOTHING
 RETURNING * INTO e;
 IF e.id IS NOT NULL THEN
  UPDATE farm_v2_bank.wallets SET balance=balance+CASE WHEN i.direction='in' THEN i.amount ELSE -i.amount END,
    updated_at=now() WHERE user_id=p_user;
 END IF;
 UPDATE farm_v2_bank.transfer_intents SET status='settled',core_transaction_id=core_id,updated_at=now()
  WHERE user_id=p_user AND request_key=p_request;
 RETURN farm_v2_bank.transfer_status(p_user,p_request);
END $$;

REVOKE ALL ON FUNCTION farm_v2_bank.transfer_status(uuid,text),farm_v2_bank.settle_transfer(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION farm_v2_bank.transfer_status(uuid,text),farm_v2_bank.settle_transfer(uuid,text) TO farm_v2_runtime;
COMMIT;
