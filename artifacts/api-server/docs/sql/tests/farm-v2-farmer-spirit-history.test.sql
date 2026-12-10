\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $qa$
DECLARE uid constant text:='00000000-0000-4000-8000-000000000071';
 tmp bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 epoch bigint:=tmp-1000;
 history jsonb;
BEGIN
 IF current_database()<>'farm_v2_farmer_spirit_qa' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'ISOLATED_SPIRIT_HISTORY_TEST_ONLY'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,effective_paid_crystals,access_state,
 warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(uid,clock_timestamp()-interval '10 days',850,'{}','{"seeds":{"1":20}}','{}',
  jsonb_build_object('owned',jsonb_build_array('尋星犬'),'activePetId','尋星犬','activeUntil',tmp+70000),'{}');
 ASSERT farm_v2_rewards.read_farmer_spirit_history(uid,tmp-20000,tmp+80000) IS NULL;
 UPDATE farm_v2_rewards.farmer_spirit_config SET active_from_ms=epoch,capture_enabled=true WHERE singleton;
 UPDATE public.farm_v2_player_state SET warehouse_state='{"seeds":{"1":10}}' WHERE user_id=uid;
 ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_rewards.farmer_spirit_event WHERE user_id=uid);
 UPDATE public.farm_v2_player_state SET pet_state=jsonb_build_object('owned',jsonb_build_array('乾坤麒麟'),
 'activePetId','乾坤麒麟','activeUntil',tmp+97000) WHERE user_id=uid;
 UPDATE public.farm_v2_player_state SET effective_paid_crystals=700 WHERE user_id=uid;
 UPDATE public.farm_v2_player_state SET pet_state=jsonb_set(pet_state,'{activeUntil}','null') WHERE user_id=uid;
 history:=farm_v2_rewards.read_farmer_spirit_history(uid,epoch-20000,tmp+100000);
 ASSERT history->>'activeFromMs'=epoch::text;
 ASSERT history#>>'{baseline,pet}'='尋星犬';
 ASSERT history#>>'{baseline,untilMs}'=(tmp+70000)::text;
 ASSERT jsonb_array_length(history->'events')=2;
 ASSERT history#>>'{events,0,spirit,pet}'='乾坤麒麟';
 ASSERT history#>>'{events,0,spirit,untilMs}'=(tmp+97000)::text;
 ASSERT history#>'{events,1,spirit}'='null'::jsonb;
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint)','EXECUTE');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.farmer_spirit_event','SELECT');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.farmer_spirit_event','INSERT');
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint)','EXECUTE');
 UPDATE farm_v2_rewards.farmer_spirit_config SET capture_enabled=false WHERE singleton;
 ASSERT farm_v2_rewards.read_farmer_spirit_history(uid,epoch-20000,tmp+100000) IS NULL;
 UPDATE public.farm_v2_player_state SET pet_state=jsonb_build_object('owned',jsonb_build_array('尋星犬'),
 'activePetId','尋星犬','activeUntil',tmp+100000) WHERE user_id=uid;
 ASSERT (SELECT count(*)=2 FROM farm_v2_rewards.farmer_spirit_event WHERE user_id=uid);
 UPDATE farm_v2_rewards.farmer_spirit_config SET capture_enabled=true,active_from_ms=tmp+12000 WHERE singleton;
 history:=farm_v2_rewards.read_farmer_spirit_history(uid,epoch-20000,tmp+20000);
 ASSERT history->>'activeFromMs'=(tmp+12000)::text;
 ASSERT history#>>'{baseline,pet}'='尋星犬';
 ASSERT jsonb_array_length(history->'events')=0;
 ASSERT (SELECT warehouse_state#>>'{seeds,1}'='10' FROM public.farm_v2_player_state WHERE user_id=uid);
 RAISE NOTICE 'PASS: dormant installation, ordered ownership and qualification changes, exact expiry, pause/re-enable boundary, permissions and untouched inventory';
END $qa$;
ROLLBACK;
