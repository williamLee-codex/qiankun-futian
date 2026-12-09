\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE u uuid:=gen_random_uuid(); u2 uuid:=gen_random_uuid(); s int;
 pots jsonb; original jsonb; saved jsonb; p_id text; r_id text; code text;
BEGIN
 INSERT INTO auth.users(id) VALUES(u),(u2);
 INSERT INTO core.users(auth_user_id,status) VALUES(u,'active'),(u2,'active');
 PERFORM public.core_wallet_get_or_create(u);
 PERFORM public.core_wallet_get_or_create(u2);
 SELECT jsonb_agg(jsonb_build_object('id','pot-'||i,'species',i,'grade',CASE WHEN i=6 THEN U&'\9EC4' ELSE U&'\9EC3' END,'displayed',i%2=0,'acquiredAt',5*i) ORDER BY i)
 INTO pots FROM generate_series(1,6) i;
 original:=jsonb_build_object('crops',jsonb_build_object('6',12),'workshop',jsonb_build_object('potGallery','{"1:test":1}'::jsonb,'pots',pots||jsonb_build_array(jsonb_build_object('id','higher','grade',U&'\7384','species',1,'displayed',false))));
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES
 (u::text,'{}',original,'{}','{}','{}'),(u2::text,'{}','{"workshop":{"pots":[{"id":"foreign","species":1,"grade":"黃"}]}}','{}','{}','{}');
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(u::text,'mystic_upgrade',6);
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.upgrade_mystic_pot(text,text,text)','EXECUTE');
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.upgrade_mystic_pot(text,text,text)','EXECUTE');
 FOR s IN 1..6 LOOP
  p_id:='pot-'||s;r_id:='request-'||s;
  INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,r_id,'WORKSHOP:mystic_upgrade:'||p_id);
  IF s=1 THEN
   BEGIN
    PERFORM farm_v2_rewards.upgrade_mystic_pot(u::text,r_id,p_id);
    RAISE EXCEPTION 'test rollback';
   EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='test rollback'; END;
   ASSERT (SELECT warehouse_state=original FROM public.farm_v2_player_state WHERE user_id=u::text);
   ASSERT (SELECT quantity=6 FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='mystic_upgrade');
  END IF;
  ASSERT (farm_v2_rewards.upgrade_mystic_pot(u::text,r_id,p_id)->>'species')::int=s;
  UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response='{"successful":true}' WHERE user_id=u::text AND request_id=r_id;
 END LOOP;
 SELECT warehouse_state INTO saved FROM public.farm_v2_player_state WHERE user_id=u::text;
 FOR s IN 0..5 LOOP
  ASSERT saved #> ARRAY['workshop','pots',s::text] = jsonb_set(pots->s,'{grade}',to_jsonb(U&'\7384'::text),false);
 END LOOP;
 ASSERT saved #- '{workshop,pots}' = original #- '{workshop,pots}';
 ASSERT (SELECT quantity=0 FROM public.farm_v2_consumable_balances WHERE user_id=u::text AND item_id='mystic_upgrade');
 ASSERT (SELECT count(*)=6 FROM public.farm_v2_consumable_ledger WHERE user_id=u::text AND item_id='mystic_upgrade' AND quantity=-1);
 FOREACH p_id IN ARRAY ARRAY['foreign','missing','higher','pot-1'] LOOP
  r_id:='invalid-'||p_id; code:=NULL;
  INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u::text,r_id,'WORKSHOP:mystic_upgrade:'||p_id);
  BEGIN
   PERFORM farm_v2_rewards.upgrade_mystic_pot(u::text,r_id,p_id);
  EXCEPTION WHEN raise_exception THEN code:=SQLERRM; END;
  ASSERT code='FARM_MYSTIC_POT_NOT_ELIGIBLE', coalesce(code,'not rejected');
 END LOOP;
 ASSERT (SELECT warehouse_state=saved FROM public.farm_v2_player_state WHERE user_id=u::text);
END $test$;
ROLLBACK;
