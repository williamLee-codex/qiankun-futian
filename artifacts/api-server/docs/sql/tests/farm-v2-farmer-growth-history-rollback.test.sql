\set ON_ERROR_STOP on
BEGIN;
SET LOCAL PLPGSQL.check_asserts=on;
DO $test$
DECLARE
  id uuid:=gen_random_uuid();
  uid text:=id::text;
  base bigint:=ceil(extract(epoch FROM clock_timestamp())*1000)::bigint-100000;
  s jsonb;
  original jsonb:='{"seeds":{"1":20},"crops":{"1":0},"workshop":{"pots":[{"id":"p1","species":1,"grade":"神","displayed":true,"acquiredAt":0}],"activeFormation":"FORMATION_PREMIUM_V2","formations":[{"id":"FORMATION_PREMIUM_V2","expiresAt":null}]}}';
BEGIN
  IF current_database()<>'farm_v2_chaos_qa' OR inet_server_port()<>56440 THEN
    RAISE EXCEPTION 'FARMER GROWTH FIXTURE ONLY IN DISPOSABLE LOCAL DATABASE';
  END IF;
  ASSERT to_regprocedure('farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)') IS NOT NULL, 'GROWTH_HISTORY_MIGRATION_MISSING';
  INSERT INTO auth.users(id) VALUES(id);
  INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
    VALUES(uid,clock_timestamp(),'{}',original,'{}','{}','{}');
  ASSERT farm_v2_rewards.read_farmer_growth_history(uid,base,base+200000) IS NULL;
  UPDATE farm_v2_rewards.farmer_growth_config SET is_active=true, active_from_ms=base+20 WHERE singleton;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{seeds,1}','10') WHERE user_id=uid;
  ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.farmer_growth_event e WHERE e.user_id=uid);
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots,0,displayed}','false') WHERE user_id=uid;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots,0,displayed}','true') WHERE user_id=uid;
  s:=farm_v2_rewards.read_farmer_growth_history(uid,base,base+200000);
  ASSERT (s->>'activeFromMs')::bigint=base+20;
  ASSERT s#>>'{baseline,pots,0,grade}'='神';
  ASSERT jsonb_array_length(s->'events')=2;
  ASSERT jsonb_array_length(s#>'{events,0,snapshot,pots}')=0;
  ASSERT s#>>'{events,1,snapshot,pots,0,grade}'='神';
  ASSERT s#>>'{baseline,seeds}' IS NULL AND s#>>'{baseline,crops}' IS NULL;
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.farmer_growth_event','INSERT');
  ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.farmer_growth_event','SELECT');
  ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)','EXECUTE');
  ASSERT NOT has_function_privilege('anon','farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)','EXECUTE');
  UPDATE farm_v2_rewards.farmer_growth_config SET is_active=false WHERE singleton;
  ASSERT farm_v2_rewards.read_farmer_growth_history(uid,base,base+200000) IS NULL;
  ASSERT (SELECT count(*)=2 FROM farm_v2_rewards.farmer_growth_event e WHERE e.user_id=uid);
  RAISE NOTICE 'Farm isolated history: dormant, no seed-only event, exact transitions, protected history and resumable pause';
END $test$;
ROLLBACK;
