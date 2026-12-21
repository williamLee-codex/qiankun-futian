BEGIN;
CREATE FUNCTION pg_temp.expect(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ISOLATION_PROOF_FAILED: %',label; END IF; END $$;

DO $p$
DECLARE u uuid:='77000000-0000-4000-8000-000000000001'; r jsonb; bal jsonb; n int;
BEGIN
 INSERT INTO auth.users VALUES(u);
 INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES(u,0);
 INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES(u,1000);

 -- 1. 中央→福田 10 金幣：兩邊同時變動。
 r:=farm_v2_bank.transfer(u,'t10','in',10);
 PERFORM pg_temp.expect((r->>'settled')::boolean,'in settles');
 PERFORM pg_temp.expect((r->>'coins')::int=10,'farm +10');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=990,'central -10');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u)=1,'one farm ledger row');

 -- 2. 同一請求重送：不重複移動。
 r:=farm_v2_bank.transfer(u,'t10','in',10);
 PERFORM pg_temp.expect((r->>'duplicate')::boolean,'replay is duplicate');
 PERFORM pg_temp.expect((r->>'coins')::int=10,'farm still 10');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=990,'central still 990');

 -- 3. 福田→中央 4 金幣。
 r:=farm_v2_bank.transfer(u,'t4','out',4);
 PERFORM pg_temp.expect((r->>'coins')::int=6,'farm -4');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=994,'central +4');

 -- 4. 餘額不足：兩邊都不動。
 -- 失敗以回傳表達（failed 必須落地），不是例外。
 r:=farm_v2_bank.transfer(u,'t99','out',99);
 PERFORM pg_temp.expect(r->>'status'='failed','overdraft reports failed');
 PERFORM pg_temp.expect(r->>'reason'='farm_insufficient','overdraft reason');
 PERFORM pg_temp.expect((SELECT status FROM farm_v2_bank.transfer_intents WHERE user_id=u AND request_key='t99')='failed','failed intent survives the call');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u AND request_key='transfer:t99')=0,'no receipt on failure');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=6,'farm unchanged after refusal');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=994,'central unchanged after refusal');

 -- 5. 斷線情境：中央已扣、福田未入（模擬舊版失敗點），狀態必須可恢復而非卡死。
 PERFORM public.core_wallet_apply_transaction(u,10,'coin','debit','farm-v2-transfer:t10b','farm_manual_transfer_in','t10b','farm_manual_transfer',NULL);
 INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status) VALUES(u,'t10b','in',10,'pending');
 bal:=farm_v2_bank.transfer_status(u,'t10b');
 PERFORM pg_temp.expect(bal->>'status'='recoverable','stuck transfer is recoverable');
 PERFORM pg_temp.expect((bal->>'locked')::boolean,'still locked before recovery');
 r:=farm_v2_bank.settle_transfer(u,'t10b');
 PERFORM pg_temp.expect((r->>'coins')::int=16,'recovery credits the farm once');
 PERFORM pg_temp.expect((r->>'locked')::boolean=false,'unlocked after settlement');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)=984,'central debited exactly once');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u AND request_key='transfer:t10b')=1,'single farm row for the recovered transfer');

 -- 6. 再跑一次恢復：不得二次入帳。
 r:=farm_v2_bank.settle_transfer(u,'t10b');
 PERFORM pg_temp.expect((r->>'coins')::int=16,'recovery is idempotent');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u)=3,'ledger row count stable');

 -- 7. 未知請求：不鎖定、不改帳。
 bal:=farm_v2_bank.transfer_status(u,'nope');
 PERFORM pg_temp.expect(bal->>'status'='unknown' AND (bal->>'locked')::boolean=false,'unknown request never locks');

 -- 8. 總量守恆：中央減少 = 福田增加。
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=u)
   +(SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=1000,'central + farm is conserved');
END $p$;
COMMIT;
SELECT 'FARM_COIN_ISOLATION_OK' AS result;
