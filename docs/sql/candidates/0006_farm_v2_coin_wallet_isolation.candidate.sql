-- 福田金幣錢包隔離（候選 migration 0018，NOT applied to any shared database）。
--
-- 規則見 docs/farm-coin-wallet-isolation-spec.md：
--   福田產出的金幣一律入 farm_v2_bank，唯一跨界管道是玩家主動的 farm_v2_bank.transfer。
-- 本檔不修改中央錢包核心、水晶機制與任何獎勵數值。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'COIN_ISOLATION_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)') IS NULL
 OR to_regprocedure('public.farm_v2_activity_credit_coins(uuid,text,date)') IS NULL
 THEN RAISE EXCEPTION 'COIN_ISOLATION_PREREQUISITE_MISSING'; END IF;
END $guard$;

-- 1. The farm wallet learns the approved reward reasons. Amounts are unchanged;
--    only the routing target changes.
CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin(p_user uuid,p_request text,p_amount integer,
  p_direction text,p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w farm_v2_bank.wallets; e farm_v2_bank.ledger;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_amount IS NULL OR p_amount<=0
 OR p_direction IS NULL OR p_direction NOT IN ('credit','debit') OR p_reference IS NULL OR p_reason IS NULL
 OR NOT ((p_direction='debit' AND p_reason IN ('farm_seed_purchase','farm_pot_synthesis','farm_decor_purchase','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_v2_land_unlock'))
 OR (p_direction='credit' AND p_reason IN ('farm_crop_exchange','farm_mission_reward',
   'farm_reward_daily_task','farm_reward_weekly_task','farm_reward_signin','farm_reward_signin_makeup',
   'farm_reward_signin_perfect','farm_reward_newbie','farm_reward_first_purchase','farm_reward_tiandao',
   'farm_reward_summit','farm_reward_merit','farm_reward_tiangong','farm_reward_rank',
   'farm_reward_chest','farm_reward_event','farm_reward_mail','farm_reward_refund',
   'farm_reward_compensation','farm_reward_reclass'))) THEN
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

-- 2. One primitive for every farm reward. Unknown reasons fail closed; there is
--    no fallback to the central wallet.
CREATE OR REPLACE FUNCTION farm_v2_bank.credit_reward(p_user uuid,p_request text,p_amount integer,
  p_reason text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_reason IS NULL OR p_reason NOT LIKE 'farm_reward_%' THEN RAISE EXCEPTION 'UNKNOWN_FARM_REWARD_SOURCE'; END IF;
 RETURN farm_v2_bank.post_coin(p_user,p_request,p_amount,'credit',p_reason,p_reference);
END $$;

-- 3. 每日／每週任務金幣改入福田錢包（金額 10 不變，來源標籤不變）。
CREATE OR REPLACE FUNCTION public.farm_v2_activity_credit_coins(p_owner uuid,p_user text,p_day date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r jsonb;
BEGIN
 r:=farm_v2_bank.credit_reward(p_owner,'activity:'||p_user||':'||p_day::text||':30',10,
   'farm_reward_daily_task','farm_v2_activity:'||p_day::text||':30');
 IF r->>'id' IS NULL THEN RAISE EXCEPTION 'ACTIVITY_FARM_WALLET_CREDIT_FAILED'; END IF;
END $$;

REVOKE ALL ON FUNCTION farm_v2_bank.credit_reward(uuid,text,integer,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.farm_v2_activity_credit_coins(uuid,text,date) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
