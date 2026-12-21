BEGIN;
CREATE FUNCTION pg_temp.expect(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'DEBIT_PROOF_FAILED: %',label; END IF; END $$;

DO $b$
DECLARE u uuid:='99000000-0000-4000-8000-000000000001'; r jsonb; farm_tx uuid; core_tx uuid;
BEGIN
 INSERT INTO auth.users VALUES(u);
 -- 中央刻意留 0：福田消費不得被中央餘額不足阻擋。
 INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES(u,0);
 INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES(u,100);
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference)
  VALUES(u,'op:opening',100,'credit','farm_reward_mail','opening');

 -- 收入：獎勵入福田。
 r:=farm_v2_bank.route_currency_reward(u,40,'coin','credit','in1','farm_v2_activity','d1','farm_v2_activity',NULL);
 PERFORM pg_temp.expect(r->>'wallet'='farm','income lands in farm');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=140,'farm 140 after income');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=0,'central untouched by income');

 -- 支出：中央 0 仍然可以從福田消費。
 r:=farm_v2_bank.route_currency_reward(u,30,'coin','debit','out1','farm_v2_seed_purchase','s1','farm_seed_pack',NULL);
 PERFORM pg_temp.expect(r->>'result_status'='created','expense created');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=110,'farm 110 after expense');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=0,'expense never touches central');
 SELECT id INTO farm_tx FROM farm_v2_bank.ledger WHERE user_id=u AND request_key='op:central:out1';

 -- 退款：原扣款在福田 → 退回福田。
 r:=farm_v2_bank.route_currency_reward(u,30,'coin','credit','rf1','farm_v2_pot_synthesis','s1','farm_pot_synthesis',farm_tx);
 PERFORM pg_temp.expect(r->>'wallet'='farm','farm refund stays in farm');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=140,'farm 140 after farm refund');

 -- 退款：歷史中央扣款 → 必須退回中央，不得入福田。
 INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES(u,50) ON CONFLICT(owner_id) DO UPDATE SET coin_balance=50;
 core_tx:=(public.core_wallet_apply_transaction(u,20,'coin','debit','legacy-buy','farm_seed_purchase','s2','farm_seed_pack',NULL)#>>'{transaction,id}')::uuid;
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=30,'central 30 after legacy debit');
 r:=farm_v2_bank.route_currency_reward(u,20,'coin','credit','rf2','farm_v2_mail','s2','farm_v2_mail',core_tx);
 PERFORM pg_temp.expect(r->>'wallet' IS NULL,'legacy refund is not a farm receipt');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=50,'legacy refund returns to central');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=140,'farm unchanged by legacy refund');

 -- 白名單不是前綴：farm_reward_ 前綴的未知來源必須被拒。
 BEGIN
   PERFORM farm_v2_bank.post_coin(u,'evil1',5,'credit','farm_reward_evil','x');
   RAISE EXCEPTION 'PREFIX_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='PREFIX_ACCEPTED' THEN RAISE EXCEPTION 'DEBIT_PROOF_FAILED: prefix whitelist accepted'; END IF;
 END;
 BEGIN
   PERFORM farm_v2_bank.route_currency_reward(u,5,'coin','credit','evil2','totally_unknown','x','y',NULL);
   RAISE EXCEPTION 'UNKNOWN_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='UNKNOWN_ACCEPTED' THEN RAISE EXCEPTION 'DEBIT_PROOF_FAILED: unknown source accepted'; END IF;
 END;

 -- 重送：同鍵只入帳一次。
 PERFORM farm_v2_bank.route_currency_reward(u,40,'coin','credit','in1','farm_v2_activity','d1','farm_v2_activity',NULL);
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=140,'replay never pays twice');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u AND request_key='op:central:in1')=1,'one farm receipt');

 -- 轉換：福田→中央，中央→福田，兩邊守恆。
 PERFORM farm_v2_bank.transfer(u,'c1','out',20);
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=120,'farm 120 after out');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=70,'central 70 after out');
 PERFORM farm_v2_bank.transfer(u,'c2','in',10);
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=130,'farm 130 after in');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=60,'central 60 after in');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)
   +(SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=190,'central + farm conserved');

 -- 帳本一致：福田餘額 = 福田帳本淨額。
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)
   =(SELECT coalesce(sum(CASE direction WHEN 'credit' THEN amount ELSE -amount END),0)
     FROM farm_v2_bank.ledger WHERE user_id=u),'farm ledger equals farm balance');
END $b$;
COMMIT;
SELECT 'FARM_COIN_DEBIT_REFUND_OK' AS result;
