\set ON_ERROR_STOP on
BEGIN;
SET LOCAL pLpgSQL.check_asserts=on;
DO $test$
DECLARE who uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); uid text:=who::text; w date:=public.farm_v2_task_period('weekly',clock_timestamp());
  d date:=public.farm_v2_activity_day_key(); voucher uuid:=gen_random_uuid(); x jsonb; y jsonb; full_write_failed boolean:=false;
  raw_initial jsonb:='{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}'; n integer;
BEGIN
 IF current_database() <> 'farm_v2_voucher_qa' OR inet_server_port() <> 56439 THEN RAISE EXCEPTION 'LOCAL ISOLATED TEST ONLY'; END IF;
 INSERT INTO auth.users(id) VALUES(who),(stranger);
 INSERT INTO core.users(auth_user_id,status) VALUES(who,'active'),(stranger,'active');
 PERFORM public.core_wallet_get_or_create(who); PERFORM public.core_wallet_get_or_create(stranger);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(uid,'{}',jsonb_build_object('workshop',raw_initial),'{}','{}','{}'),(stranger::text,'{}',jsonb_build_object('workshop',raw_initial),'{}','{}','{}');
 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 SELECT uid,'talisman','real-test:'||i,'talisman',clock_timestamp() FROM generate_series(1,3) i;
 INSERT INTO public.farm_v2_activity_day(user_id,day,tasks)
 SELECT uid,d,jsonb_agg(jsonb_build_object('id','fixture-'||k,'label','Synthetic','event',ev,'target',1,'mode','occurrences'))
 FROM (VALUES(1,'plant'),(2,'harvest'),(3,'buy_seeds'),(4,'synthesize'),(5,'display_pot'),(6,'inspect_warehouse')) v(k,ev);
 INSERT INTO public.farm_v2_activity_event(user_id,day,transaction_id,event_type,quantity)
 SELECT uid,d,ev,ev,1 FROM unnest(ARRAY['plant','harvest','buy_seeds']) ev;
 ASSERT farm_v2_rewards.recurring_tasks(uid,'weekly','talisman',w)->>'status'='claimed';
 ASSERT farm_v2_rewards.activity(uid,'claim',60)->>'status'='claimed';
 ASSERT jsonb_array_length((SELECT warehouse_state#>'{workshop,pots}' FROM public.farm_v2_player_state WHERE user_id=uid))=0,
  'Weekly and daily awards must not directly grant pots';
 ASSERT farm_v2_rewards.read_consumables(uid)#>>'{items,random_yellow_pot}'='3';
 ASSERT farm_v2_rewards.recurring_tasks(uid,'weekly','talisman',w)->>'status'='already_claimed';
 ASSERT farm_v2_rewards.activity(uid,'claim',60)->>'status'='already_claimed';
 ASSERT farm_v2_rewards.read_consumables(uid)#>>'{items,random_yellow_pot}'='3';
 ASSERT farm_v2_rewards.redeem_random_yellow_pot(stranger::text,voucher)->>'status'='missing_item';
 ASSERT farm_v2_rewards.redeem_random_yellow_pot('bad-identity',voucher)->>'status'='unverified_identity';
 -- Force a downstream warehouse failure after obtaining the positive balance; ensure no debit.
 UPDATE public.farm_v2_player_state SET warehouse_state='{"workshop":{"pots":{}}}' WHERE user_id=uid;
 BEGIN
  PERFORM farm_v2_rewards.redeem_random_yellow_pot(uid,voucher);
 EXCEPTION WHEN raise_exception THEN full_write_failed:=SQLERRM='FARM_RANDOM_POT_INVALID_WORKSHOP'; END;
 ASSERT full_write_failed;
 ASSERT farm_v2_rewards.read_consumables(uid)#>>'{items,random_yellow_pot}'='3';
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_build_object('workshop',raw_initial) WHERE user_id=uid;
 x:=farm_v2_rewards.redeem_random_yellow_pot(uid,voucher);
 y:=farm_v2_rewards.redeem_random_yellow_pot(uid,voucher);
 ASSERT x->>'status'='redeemed' AND y->>'status'='already_redeemed' AND x->'reward'=y->'reward';
 ASSERT x#>>'{reward,grade}'='黃' AND (x#>>'{reward,species}')::int BETWEEN 1 AND 6;
 ASSERT x#>>'{reward,id}' IN (SELECT t->>'id' FROM public.farm_v2_player_state p
  CROSS JOIN LATERAL jsonb_array_elements(p.warehouse_state#>'{workshop,pots}') t WHERE p.user_id=uid);
 ASSERT farm_v2_rewards.read_consumables(uid)#>>'{items,random_yellow_pot}'='2';
 ASSERT (SELECT count(*) FROM public.farm_v2_task_event WHERE user_id=uid AND event_type='talisman')=3;
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.redeem_random_yellow_pot(text,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','farm_v2_rewards.redeem_random_yellow_pot(text,uuid)','EXECUTE');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_rewards.random_yellow_pot_ledger','SELECT,INSERT,UPDATE,DELETE');
 RAISE NOTICE 'Passed weekly+daily claims, no direct grant, retries and isolation, rollback, one debit/one pot, no talisman count';
END $test$;
ROLLBACK;