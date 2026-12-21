\set ON_ERROR_STOP on
BEGIN;
SET LOCAL PLPGSQL.check_asserts=on;

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); uid text:=u::text;
  ts timestamptz:=date_trunc('milliseconds',clock_timestamp());
  wh jsonb:='{"seeds":{"6":7},"crops":{"6":3},"workshop":{"pots":[{"id":"display-6","species":6,"grade":"玄","displayed":true},{"id":"stored-6","species":6,"grade":"神","displayed":false},{"id":"other","species":3,"grade":"神","displayed":true}]}}';
  old_clock jsonb:='{"anchorAt":140000,"processedCycle":3,"pending":2}';
  r jsonb; fault_failed boolean:=false;
BEGIN
  IF current_database()<>'farm_v2_chaos_qa' OR inet_server_port()<>56440 THEN
    RAISE EXCEPTION 'ISOLATED LOCAL CHAOS TEST ONLY';
  END IF;
  INSERT INTO auth.users(id) VALUES(u);
  INSERT INTO core.users(auth_user_id,status) VALUES(u,'active');
  PERFORM public.core_wallet_get_or_create(u);
  INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state,chaos_seed_state)
    VALUES(uid,ts-interval '5000 hours','{}',wh,'{}','{}','{}',old_clock);
  ASSERT farm_v2_rewards.settle_chaos_crystal(uid,false)->>'status'='not_active',
    'installation is dormant until activated';
  ASSERT NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=u);

  -- Operator-only historical timestamp is a test fixture, never a production activation recipe.
  UPDATE farm_v2_rewards.chaos_crystal_config SET activated_at=ts-interval '1457 hours';
  ASSERT farm_v2_rewards.settle_chaos_crystal('unknown',true)->>'status'='unverified_identity';
  r:=farm_v2_rewards.settle_chaos_crystal(uid,false);
  ASSERT r->>'status'='ready' AND (r->>'completedCycles')::bigint=2;
  ASSERT (r->>'pendingCycles')::integer=2;
  ASSERT (r->>'remainingActiveMs')::bigint BETWEEN 702*3600000::bigint AND 703*3600000::bigint;
  ASSERT (SELECT count(*)=2 AND bool_and(grade='玄' AND chaos_seeds=1 AND earth_vouchers=1)
    FROM farm_v2_rewards.chaos_crystal_cycle WHERE owner_id=u);
  ASSERT (SELECT min(completed_at)=ts-interval '737 hours'
    FROM farm_v2_rewards.chaos_crystal_cycle WHERE owner_id=u);
  ASSERT (SELECT warehouse_state=wh FROM public.farm_v2_player_state WHERE user_id=uid);

  INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_transaction)
  VALUES(uid,'chaos-probe','WORKSHOP:{"kind":"synthesize"}','PENDING','{"assetPlan":{"before":{}}}');
  r:=farm_v2_rewards.settle_chaos_crystal(uid,true);
  ASSERT r->>'status'='recovery_required';
  ASSERT (SELECT warehouse_state=wh FROM public.farm_v2_player_state WHERE user_id=uid);
  ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery WHERE owner_id=u);
  DELETE FROM public.farm_v2_mutation WHERE user_id=uid AND request_id='chaos-probe';

  -- Fail the second asset write after the seed update. The RPC must roll back
  -- the seed credit and its receipt, leaving both earned cycles retryable.
  EXECUTE format('ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award ADD CONSTRAINT test_voucher_fault CHECK (owner_id<>%L::uuid) NOT VALID',u);
  BEGIN
    PERFORM farm_v2_rewards.settle_chaos_crystal(uid,true);
  EXCEPTION WHEN check_violation THEN fault_failed:=true;
  END;
  ASSERT fault_failed;
  ASSERT (SELECT warehouse_state=wh FROM public.farm_v2_player_state WHERE user_id=uid);
  ASSERT NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery WHERE owner_id=u);
  ASSERT NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=u);
  ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award DROP CONSTRAINT test_voucher_fault;

  r:=farm_v2_rewards.settle_chaos_crystal(uid,true);
  ASSERT r->>'status'='ready' AND (r->>'deliveredCycles')::integer=2;
  ASSERT (SELECT warehouse_state#>>'{seeds,6}'='9' AND warehouse_state#>>'{crops,6}'='3'
    AND warehouse_state#>'{workshop}'=wh#>'{workshop}' AND chaos_seed_state=old_clock
    FROM public.farm_v2_player_state WHERE user_id=uid);
  ASSERT (SELECT count(*)=2 AND sum(quantity)=2 FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=u);
  ASSERT (farm_v2_rewards.settle_chaos_crystal(uid,true)->>'deliveredCycles')::integer=0;
  ASSERT (SELECT warehouse_state#>>'{seeds,6}'='9' FROM public.farm_v2_player_state WHERE user_id=uid);

  -- Establish an exact valid old-rank boundary and transition it through a warehouse write.
  UPDATE farm_v2_rewards.chaos_crystal_timer
    SET settled_at=date_trunc('milliseconds',clock_timestamp())-interval '1 second', accrued_ms=2591999500
    WHERE owner_id=u;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots,0,grade}','"神"')
    WHERE user_id=uid;
  ASSERT (SELECT grade='玄' AND earth_vouchers=1 FROM farm_v2_rewards.chaos_crystal_cycle
    WHERE owner_id=u AND cycle_no=3);
  ASSERT (SELECT displayed_grade='神' AND completed_cycles=3 AND accrued_ms<10000
    FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=u);

  -- Removing pauses, even after a long persisted delay; redisplaying does not reset earned time.
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots,0,displayed}','false')
    WHERE user_id=uid;
  ASSERT (SELECT displayed_grade IS NULL FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=u);
  UPDATE farm_v2_rewards.chaos_crystal_timer
    SET settled_at=ts-interval '999 hours',accrued_ms=120000
    WHERE owner_id=u;
  PERFORM farm_v2_rewards.settle_chaos_crystal(uid,false);
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots,0,displayed}','true')
    WHERE user_id=uid;
  ASSERT (SELECT displayed_grade='神' AND completed_cycles=3 AND accrued_ms=120000
    FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=u);

  ASSERT NOT EXISTS(SELECT 1 FROM (VALUES ('黃',1,0),('玄',1,1),('地',2,0),('天',2,2),('仙',3,0),('神',3,3)) e(grade,s,v)
    LEFT JOIN LATERAL farm_v2_rewards.chaos_crystal_reward(e.grade) a ON true WHERE a.seeds IS DISTINCT FROM e.s OR a.vouchers IS DISTINCT FROM e.v);
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.chaos_crystal_timer','UPDATE');
  ASSERT NOT has_function_privilege('anon','farm_v2_rewards.settle_chaos_crystal(text,boolean)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.settle_chaos_crystal(text,boolean)','EXECUTE');
  ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.settle_chaos_crystal(text,boolean)','EXECUTE');
  ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_rewards.chaos_crystal_advance(uuid,text,text,timestamptz,timestamptz)','EXECUTE');
  RAISE NOTICE 'Chaos crystal live-schema fixture passed: explicit cutover, offline catch-up, journal, reservation, atomic delivery, repeat delivery, grade transition, pause/resume, and role isolation';
END $test$;
ROLLBACK;
