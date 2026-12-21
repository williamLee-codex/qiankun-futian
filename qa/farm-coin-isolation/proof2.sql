BEGIN;
CREATE FUNCTION pg_temp.expect(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ISOLATION_PROOF_FAILED: %',label; END IF; END $$;

-- 9. 獎勵收據：金幣入福田、回傳與中央同形狀、重送不重複、未知來源 fail closed。
DO $r$
DECLARE u uuid:='77000000-0000-4000-8000-000000000002'; a jsonb; b jsonb;
BEGIN
 INSERT INTO auth.users VALUES(u);
 INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES(u,0);
 a:=farm_v2_bank.apply_coin_reward(u,10,'farm-v2:signin:u:1:1','farm_v2_signin','1:1','farm_v2_signin');
 PERFORM pg_temp.expect(a->>'result_status'='created','first reward is created');
 PERFORM pg_temp.expect((a#>>'{transaction,id}') IS NOT NULL,'receipt carries a transaction id');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=10,'reward lands in the farm wallet');
 PERFORM pg_temp.expect((SELECT coalesce(sum(coin_balance),0) FROM public.core_wallets WHERE owner_id=u)=0,'central untouched by rewards');
 b:=farm_v2_bank.apply_coin_reward(u,10,'farm-v2:signin:u:1:1','farm_v2_signin','1:1','farm_v2_signin');
 PERFORM pg_temp.expect(b->>'result_status'='duplicate','replay is duplicate');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=10,'replay never pays twice');
 BEGIN
   PERFORM farm_v2_bank.apply_coin_reward(u,10,'k','farm_v2_unknown_source','r','a');
   RAISE EXCEPTION 'UNKNOWN_SOURCE_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='UNKNOWN_SOURCE_ACCEPTED' THEN RAISE EXCEPTION 'ISOLATION_PROOF_FAILED: unknown source accepted'; END IF;
 END;
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u)=1,'one ledger row only');
END $r$;

-- 10. duplicate 一致性：中央那筆若不是同一帳號／金額／方向，拒絕補帳。
DO $m$
DECLARE u uuid:='77000000-0000-4000-8000-000000000003'; other uuid:='77000000-0000-4000-8000-000000000004';
BEGIN
 INSERT INTO auth.users VALUES(u),(other);
 INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES(u,0);
 INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES(u,1000);
 PERFORM public.core_wallet_apply_transaction(u,7,'coin','debit','farm-v2-transfer:bad','farm_manual_transfer_in','bad','farm_manual_transfer',NULL);
 INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status) VALUES(u,'bad','in',10,'pending');
 BEGIN
   PERFORM farm_v2_bank.settle_transfer(u,'bad');
   RAISE EXCEPTION 'MISMATCH_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='MISMATCH_ACCEPTED' THEN RAISE EXCEPTION 'ISOLATION_PROOF_FAILED: amount mismatch accepted'; END IF;
 END;
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=0,'mismatch credits nothing');
 PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=u)=0,'mismatch writes no receipt');
 -- 別人的收據同樣不得被認領
 INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES(other,1000);
 PERFORM public.core_wallet_apply_transaction(other,10,'coin','debit','farm-v2-transfer:foreign','farm_manual_transfer_in','foreign','farm_manual_transfer',NULL);
 INSERT INTO farm_v2_bank.transfer_intents(user_id,request_key,direction,amount,status) VALUES(u,'foreign','in',10,'pending');
 PERFORM pg_temp.expect((farm_v2_bank.settle_transfer(u,'foreign')->>'status')<>'settled','a foreign receipt never settles');
 PERFORM pg_temp.expect((SELECT balance FROM farm_v2_bank.wallets WHERE user_id=u)=0,'foreign receipt credits nothing');
 PERFORM pg_temp.expect((SELECT coin_balance FROM public.core_wallets WHERE owner_id=other)=990,'the other account keeps its own debit');
END $m$;

-- 11. 三個簽到函式不再有金幣的中央呼叫（水晶仍在中央）。
DO $s$
DECLARE f text; d text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.farm_v2_signin_claim_coin_day','public.farm_v2_signin_makeup_coin_day','public.farm_v2_signin_claim_perfect'] LOOP
   d:=pg_get_functiondef(f::regproc);
   -- 全勤仍有水晶走中央；其餘兩個函式不得再有任何中央金幣呼叫。
   IF f='public.farm_v2_signin_claim_perfect' THEN
     PERFORM pg_temp.expect((length(d)-length(replace(d,'core_wallet_apply_transaction','')))/length('core_wallet_apply_transaction')=1,'only the crystal call stays in '||f);
   ELSE
     PERFORM pg_temp.expect(position('core_wallet_apply_transaction' in d)=0,'no central call in '||f);
   END IF;
   PERFORM pg_temp.expect(position('apply_coin_reward' in d)>0,'farm reward call in '||f);
 END LOOP;
 d:=pg_get_functiondef('public.farm_v2_signin_claim_perfect'::regproc);
 PERFORM pg_temp.expect(position('crystal' in d)>0,'perfect attendance still credits crystals centrally');
END $s$;
COMMIT;
SELECT 'FARM_COIN_RECEIPTS_OK' AS result;
