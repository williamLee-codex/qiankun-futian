\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE u text:='00000000-0000-4000-8000-000000000001'; i int; tier int;
 items text[]:=ARRAY['yellow_upgrade','mystic_upgrade','earth_upgrade'];
 grades text[]:=ARRAY['黃','玄','地','天']; pot text; req text; k text;
 original jsonb; state jsonb; receipt jsonb; old_receipt jsonb;
BEGIN
 ASSERT has_function_privilege('farm_v2_runtime','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','EXECUTE');
 SELECT jsonb_build_object('crops','{"6":12}'::jsonb,'workshop',jsonb_build_object('potGallery','{"unchanged":true}'::jsonb,'pots',jsonb_agg(
 jsonb_build_object('id','pot-'||gs,'species',gs,'grade',CASE WHEN gs=6 THEN '黄' ELSE '黃' END,'displayed',gs%2=0,'acquiredAt',5*gs) ORDER BY gs)))
 INTO original FROM generate_series(1,6) gs;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(u,'{}',original,'{}','{}','{}') ON CONFLICT(user_id) DO UPDATE SET warehouse_state=EXCLUDED.warehouse_state;
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
 SELECT u,item,6 FROM unnest(items) item;
 ASSERT (farm_v2_rewards.read_planter_upgrades(u)->>'earth_upgrade')::int=6;
 ASSERT farm_v2_rewards.read_planter_upgrades('unverified')->>'status'='unverified_identity';
 -- This response represents a pre-correction Mystic operation already settled.
 old_receipt:='{"successful":true,"potId":"pot-1","species":1}';
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action,transaction_state,response)
 VALUES(u,'historical','WORKSHOP:mystic_upgrade:pot-1','COMPLETED',old_receipt);
 ASSERT farm_v2_rewards.upgrade_mystic_pot(u,'historical','pot-1')=old_receipt;
 ASSERT farm_v2_rewards.upgrade_planter_pot(u,'historical','pot-1','mystic_upgrade')=old_receipt;
 ASSERT (SELECT quantity=6 FROM public.farm_v2_consumable_balances WHERE user_id=u AND item_id='mystic_upgrade');
 -- A never-authorized ID and a mismatched grade must not debit anything.
 BEGIN
  PERFORM farm_v2_rewards.upgrade_planter_pot(u,'bogus','pot-1','random_yellow_pot');
  RAISE EXCEPTION 'unexpected success';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='INVALID_FARM_MYSTIC_POT_UPGRADE'; END;
 INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u,'wrong-grade','WORKSHOP:mystic_upgrade:pot-1');
 BEGIN
  PERFORM farm_v2_rewards.upgrade_mystic_pot(u,'wrong-grade','pot-1');
  RAISE EXCEPTION 'unexpected success';
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='FARM_MYSTIC_POT_NOT_ELIGIBLE'; END;
 ASSERT (SELECT warehouse_state=original FROM public.farm_v2_player_state WHERE user_id=u);
 FOR tier IN 1..3 LOOP
  k:=items[tier];
  FOR i IN 1..6 LOOP
   pot:='pot-'||i;req:='upgrade-'||tier||'-'||i;
   INSERT INTO public.farm_v2_mutation(user_id,request_id,action) VALUES(u,req,'WORKSHOP:'||k||':'||pot);
   IF i=1 THEN
    BEGIN
     PERFORM farm_v2_rewards.upgrade_planter_pot(u,req,pot,k);
     RAISE EXCEPTION 'ROLLBACK_TEST';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='ROLLBACK_TEST'; END;
    ASSERT (SELECT quantity=6 FROM public.farm_v2_consumable_balances WHERE user_id=u AND item_id=k);
    ASSERT (SELECT count(*)=0 FROM public.farm_v2_consumable_ledger WHERE user_id=u AND item_id=k);
   END IF;
   receipt:=farm_v2_rewards.upgrade_planter_pot(u,req,pot,k);
   ASSERT receipt=jsonb_build_object('successful',true,'potId',pot,'species',i,'itemId',k,'fromGrade',grades[tier],'toGrade',grades[tier+1]);
   UPDATE public.farm_v2_mutation SET transaction_state='COMPLETED',response=receipt WHERE user_id=u AND request_id=req;
   ASSERT farm_v2_rewards.upgrade_planter_pot(u,req,pot,k)=receipt;
  END LOOP;
  SELECT warehouse_state INTO state FROM public.farm_v2_player_state WHERE user_id=u;
  FOR i IN 0..5 LOOP
   ASSERT state #> ARRAY['workshop','pots',i::text] = jsonb_set(original #> ARRAY['workshop','pots',i::text],'{grade}',to_jsonb(grades[tier+1]),false);
  END LOOP;
  ASSERT state #- '{workshop,pots}' = original #- '{workshop,pots}';
  ASSERT (SELECT quantity=0 FROM public.farm_v2_consumable_balances WHERE user_id=u AND item_id=k);
  ASSERT (SELECT count(*)=6 FROM public.farm_v2_consumable_ledger WHERE user_id=u AND item_id=k AND quantity=-1);
 END LOOP;
 ASSERT (SELECT count(*)=18 FROM public.farm_v2_consumable_ledger WHERE user_id=u);
END $test$;
ROLLBACK;
