-- 歷史錯誤入帳修正腳本（預設只盤點，不寫任何資料）。
--
-- 用法：
--   1. 直接執行 = dry run，只輸出待修正清單（本檔結尾固定 ROLLBACK）。
--   2. 修正需顯式開啟：同一個 transaction 內先 SET LOCAL farm_v2.reclass_apply='yes'。
--   3. 正式庫不得由自動流程執行；必須人工覆核 dry run 的筆數與金額後再跑。
-- 原則：只處理「福田來源卻入中央錢包」的金幣；沖銷與補入同金額、同交易；
--       已沖銷或已補入的列不再處理，因此不會重複發獎；中央＋福田總量不變。
BEGIN;
DO $reclass$
DECLARE
  apply_mode boolean := coalesce(current_setting('farm_v2.reclass_apply',true),'no')='yes';
  r record; v_reversal uuid; v_farm uuid; n int := 0; total bigint := 0;
BEGIN
  FOR r IN
    SELECT l.id, l.owner_id, l.amount, l.idempotency_key, l.reason
    FROM public.core_wallet_ledger l
    WHERE l.currency='coin' AND l.direction='credit'
      AND (l.reason LIKE 'farm_v2_signin%' OR l.reason LIKE 'farm_v2_activity%'
        OR l.reason LIKE 'farm_v2_compensation%' OR l.reason LIKE 'farm_v2_crop%'
        OR l.reason LIKE 'farm_v2_chest%' OR l.reason LIKE 'farm_v2_mail%')
      AND NOT EXISTS (SELECT 1 FROM public.core_wallet_ledger x WHERE x.reversal_of = l.id)
      AND NOT EXISTS (SELECT 1 FROM farm_v2_bank.ledger f WHERE f.request_key = 'op:reclass:'||l.id)
    ORDER BY l.created_at
  LOOP
    n := n + 1; total := total + r.amount;
    RAISE NOTICE 'candidate core_ledger=% owner=% amount=% reason=%', r.id, r.owner_id, r.amount, r.reason;
    CONTINUE WHEN NOT apply_mode;
    -- 1) 沖銷中央那一筆（反向、同金額、reversal_of 指向原列）。
    INSERT INTO public.core_wallet_ledger(owner_id,currency,direction,amount,idempotency_key,reason,reference,app,reversal_of)
    VALUES(r.owner_id,'coin','debit',r.amount,'farm-v2:reclass:'||r.id,'farm_v2_coin_reclass_reversal',
           r.id::text,'farm_v2_coin_reclass',r.id)
    ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_reversal;
    IF v_reversal IS NULL THEN CONTINUE; END IF;
    UPDATE public.core_wallets SET coin_balance = coin_balance - r.amount WHERE owner_id = r.owner_id;
    -- 2) 同金額補入福田錢包。
    v_farm := (farm_v2_bank.post_coin(r.owner_id,'reclass:'||r.id,r.amount,'credit',
      'farm_reward_reclass',r.idempotency_key)->>'id')::uuid;
    RAISE NOTICE 'reclassified core_ledger=% farm_ledger=%', r.id, v_farm;
  END LOOP;
  RAISE NOTICE 'FARM_COIN_RECLASS % pending=% total_coins=%',
    CASE WHEN apply_mode THEN 'APPLIED' ELSE 'DRY_RUN' END, n, total;
END $reclass$;
ROLLBACK;
