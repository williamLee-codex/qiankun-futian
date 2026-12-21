\set ON_ERROR_STOP on
BEGIN;
SET LOCAL PLPGSQL.check_asserts=on;
DO $test$
DECLARE
  who uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); uid text:=who::text;
  req uuid:=gen_random_uuid(); second_req uuid:=gen_random_uuid(); r jsonb; replay jsonb;
  stamped timestamptz:=date_trunc('milliseconds',clock_timestamp()); did_fail boolean:=false;
  wh jsonb:='{"seeds":{"6":7},"crops":{"6":2},"workshop":{"pots":[{"id":"preserved","species":1,"grade":"神","displayed":true}],"materials":{"蘊靈砂":3}}}';
BEGIN
  IF current_database()<>'farm_v2_chaos_qa' OR inet_server_port()<>56440 THEN
    RAISE EXCEPTION 'ISOLATED LOCAL EARTH VOUCHER TEST ONLY';
  END IF;
  INSERT INTO auth.users(id) VALUES(who),(stranger);
  INSERT INTO core.users(auth_user_id,status) VALUES(who,'active'),(stranger,'active');
  PERFORM public.core_wallet_get_or_create(who);
  PERFORM public.core_wallet_get_or_create(stranger);
  INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
    VALUES(uid,'{}',wh,'{}','{}','{}'),(stranger::text,'{}',wh,'{}','{}','{}');
  INSERT INTO farm_v2_rewards.chaos_crystal_timer(owner_id,settled_at,accrued_ms,completed_cycles)
    VALUES(who,stamped,0,1);
  INSERT INTO farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no,completed_at,grade,chaos_seeds,earth_vouchers)
    VALUES(who,1,stamped,'天',2,2);
  INSERT INTO farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no,delivered_at) VALUES(who,1,stamped);
  INSERT INTO farm_v2_rewards.chaos_crystal_earth_voucher_award(owner_id,cycle_no,quantity) VALUES(who,1,2);
  ASSERT farm_v2_rewards.read_earth_pot_voucher_balance(uid)='{"status":"ready","quantity":2}'::jsonb;
  ASSERT farm_v2_rewards.read_earth_pot_voucher_balance(stranger::text)='{"status":"ready","quantity":0}'::jsonb;
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher('not-wallet',req)->>'status'='unverified_identity';
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher(stranger::text,req)->>'status'='missing_item';

  INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_transaction)
    VALUES(uid,'earth-reserved','WORKSHOP:{"kind":"synthesize"}','PENDING','{"assetPlan":{"before":{}}}');
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher(uid,req)->>'status'='recovery_required';
  ASSERT (SELECT warehouse_state=wh FROM public.farm_v2_player_state WHERE user_id=uid);
  ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=who);
  DELETE FROM public.farm_v2_mutation WHERE user_id=uid AND request_id='earth-reserved';

  -- Fail the warehouse write after the debit receipt INSERT; both must roll back.
  EXECUTE format('ALTER TABLE public.farm_v2_player_state ADD CONSTRAINT test_earth_fault CHECK (user_id<>%L OR jsonb_array_length(warehouse_state#>''{workshop,pots}'')=1) NOT VALID',uid);
  BEGIN
    PERFORM farm_v2_rewards.redeem_earth_pot_voucher(uid,req);
  EXCEPTION WHEN check_violation THEN did_fail:=true;
  END;
  ASSERT did_fail;
  ASSERT farm_v2_rewards.read_earth_pot_voucher_balance(uid)->>'quantity'='2';
  ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=who);
  ALTER TABLE public.farm_v2_player_state DROP CONSTRAINT test_earth_fault;

  r:=farm_v2_rewards.redeem_earth_pot_voucher(uid,req);
  replay:=farm_v2_rewards.redeem_earth_pot_voucher(uid,req);
  ASSERT r->>'status'='redeemed' AND replay->>'status'='already_redeemed' AND r->'reward'=replay->'reward';
  ASSERT r#>>'{reward,grade}'='地' AND (r#>>'{reward,species}')::integer BETWEEN 1 AND 6;
  ASSERT (SELECT jsonb_array_length(warehouse_state#>'{workshop,pots}')=2
      AND warehouse_state#>'{workshop,pots,0}'=wh#>'{workshop,pots,0}'
      AND warehouse_state#>'{workshop,pots,1}'=r->'reward'
      AND warehouse_state#>'{seeds}'=wh#>'{seeds}' AND warehouse_state#>'{crops}'=wh#>'{crops}'
      AND warehouse_state#>'{workshop,materials}'=wh#>'{workshop,materials}'
    FROM public.farm_v2_player_state WHERE user_id=uid);
  ASSERT (SELECT count(*)=1 FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=who);
  ASSERT farm_v2_rewards.read_earth_pot_voucher_balance(uid)->>'quantity'='1';
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher(uid,second_req)->>'status'='redeemed';
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher(uid,gen_random_uuid())->>'status'='missing_item';
  ASSERT farm_v2_rewards.redeem_earth_pot_voucher(uid,req)->>'status'='already_redeemed';
  ASSERT farm_v2_rewards.read_earth_pot_voucher_balance(uid)->>'quantity'='0';
  ASSERT (SELECT sum(quantity)=2 FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=who);
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.chaos_crystal_earth_voucher_spend','INSERT');
  ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('anon','farm_v2_rewards.read_earth_pot_voucher_balance(text)','EXECUTE');
  ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)','EXECUTE');
  RAISE NOTICE 'Earth voucher isolated schema passed: identity, reservation, atomic rollback, idempotency, 地 pot delivery, unrelated assets unchanged, and privilege boundary';
END $test$;
ROLLBACK;
