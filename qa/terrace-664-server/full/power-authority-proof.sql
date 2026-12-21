\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $proof$
DECLARE
 t uuid:=gen_random_uuid(); a uuid:='01000000-0000-4000-8000-000000000001'; b uuid:='01000000-0000-4000-8000-000000000002';
 unmatched uuid:='01000000-0000-4000-8000-000000000003';
 ca uuid:='02000000-0000-4000-8000-000000000001'; cb uuid:='02000000-0000-4000-8000-000000000002';
 wa uuid:='03000000-0000-4000-8000-000000000001'; wb uuid:='03000000-0000-4000-8000-000000000002';
 friend_id uuid; request uuid:=gen_random_uuid(); w date:='2027-01-11'; at1 timestamptz:='2027-01-11 08:01+08'; r jsonb; tap jsonb;
BEGIN
 IF to_regprocedure('terrace_tap_qa.power_from_authoritative(uuid)') IS NULL THEN RAISE EXCEPTION 'TERRACE_POWER_SOURCE_MISSING'; END IF;
 INSERT INTO auth.users VALUES(a),(b),(unmatched);
 INSERT INTO core.users VALUES(ca,a),(cb,b);
 INSERT INTO core.wallets VALUES(wa,ca),(wb,cb);
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount) VALUES(wa,'paid_crystal','credit',999),(wa,'paid_crystal','debit',300),(wb,'free_crystal','credit',999);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,effective_paid_crystals,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,0,'{}','{}','{}','{"owned":["尋星犬","尋星犬","辟邪狻猊"],"activePetId":null}','{"entitled":false}'),
       (b::text,at1,999,'{}','{}','{}','{"owned":["尋星犬","噬時諦聽","乾坤麒麟"],"activePetId":"乾坤麒麟"}','{"entitled":true}'),
       (unmatched::text,at1,999,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',true FROM generate_series(1,6) i
 UNION ALL SELECT b::text,i,'EMPTY',i IN(1,4,5,6) FROM generate_series(1,6) i;
 INSERT INTO public.platform_friendships(user_a_id,user_b_id,status) VALUES(a,b,'active');
 FOR i IN 1..84 LOOP
  friend_id:=('ff000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
  INSERT INTO auth.users VALUES(friend_id);
  INSERT INTO public.platform_friendships(user_a_id,user_b_id,status,blocked_by_user_id)
    VALUES(a,friend_id,CASE WHEN i>81 THEN 'blocked' ELSE 'active' END,CASE WHEN i>81 THEN a END);
 END LOOP;
 INSERT INTO public.platform_friendships(user_a_id,user_b_id,status,blocked_by_user_id) VALUES(b,friend_id,'blocked',friend_id);
 r:=terrace_tap_qa.power_from_authoritative(a);
 IF r IS DISTINCT FROM '{"status":"ok","land_bonus":31,"pet_bonus":20,"friend_bonus":40,"farmer_bonus":15,"friends_scored":80,"extra":106,"reference":136}'::jsonb
 THEN RAISE EXCEPTION 'MAX_PROFILE:%',r; END IF;
 r:=terrace_tap_qa.power_from_authoritative(b);
 IF r IS DISTINCT FROM '{"status":"ok","land_bonus":1,"pet_bonus":1,"friend_bonus":0.5,"farmer_bonus":0,"friends_scored":1,"extra":2.5,"reference":32.5}'::jsonb
 OR terrace_tap_qa.power_from_authoritative(unmatched)->>'status'<>'identity_unverified'
 OR terrace_tap_qa.power_roll(106,0)<>115 OR terrace_tap_qa.power_roll(106,1)<>157 OR terrace_tap_qa.power_roll(0,.02)<>30
 THEN RAISE EXCEPTION 'FILTER_OR_ROLL:%',r; END IF;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,CASE WHEN l.layer=1 AND s=1 THEN 'rock' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-CASE WHEN l.layer=1 THEN 2 ELSE 0 END) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_join_at(t,b,at1)<>'ok' THEN RAISE EXCEPTION 'JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'ARM'; END IF;
 tap:=terrace_tap_qa.perform_authoritative_power(t,w,a,request,1,1,'manual',at1);
 IF tap->>'status'<>'ok' OR (tap->>'rolled_base')::int NOT BETWEEN 115 AND 157 OR (tap->>'personal_points')::int IS DISTINCT FROM (tap->>'rolled_base')::int
 THEN RAISE EXCEPTION 'AUTH_TAP:%',tap; END IF;
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount) VALUES(wa,'paid_crystal','refund',550);
 r:=terrace_tap_qa.power_from_authoritative(a);
 IF (r->>'reference')::numeric<>93 OR r->>'farmer_bonus'<>'0' OR r->>'pet_bonus'<>'4' OR r->>'land_bonus'<>'19'
 THEN RAISE EXCEPTION 'REFUND:%',r; END IF;
 IF terrace_tap_qa.perform_authoritative_power(t,w,a,request,1,1,'manual',at1) IS DISTINCT FROM tap
 OR NOT EXISTS(SELECT FROM terrace_tap_qa.power_receipt WHERE team_id=t AND request_id=request AND extra=106)
 OR has_function_privilege('terrace_tap_worker_qa','terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 OR has_function_privilege('authenticated','terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,int,int,text,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'RETRY_OR_SCOPE'; END IF;
 DELETE FROM public.farm_v2_land WHERE user_id=b::text AND land_id=2;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,b,gen_random_uuid(),1,2,'manual',at1);
 IF r->>'status'<>'lands_unavailable' OR EXISTS(SELECT FROM terrace_tap_qa.receipt WHERE team_id=t AND actor_id=b)
 THEN RAISE EXCEPTION 'PARTIAL_AUTHORITY_CONSUMED:%',r; END IF;
 RAISE NOTICE 'PASS source-qualified max 136, range 115–157, all owned pets not active, capped mutual, refunds, original frozen roll on retry, no arbitrary client strength';
END $proof$;
ROLLBACK;
