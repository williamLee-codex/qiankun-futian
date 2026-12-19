CREATE FUNCTION pg_temp.checkit(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',msg; END IF; RAISE NOTICE 'PASS %',msg; END $$;
SELECT pg_temp.checkit((SELECT count(*) FROM old_catalog_before)=24 AND NOT EXISTS(
 SELECT * FROM old_catalog_before EXCEPT SELECT * FROM farm_v2_terrace.fruit_shop_catalog
) AND NOT EXISTS (SELECT * FROM farm_v2_terrace.fruit_shop_catalog EXCEPT SELECT * FROM old_catalog_before),'old 24 identical, every column');
SELECT pg_temp.checkit((SELECT string_agg(id||':'||grade||':'||zhu||':'||bodhi||':'||creation||':'||weekly_supply||':'||weekly_use_cap,',' ORDER BY id)
 FROM farm_v2_terrace.tian_gong_catalog)=
 'T01:凡藏:8:0:0:5:5,T02:靈藏:12:3:0:5:5,T03:凡藏:5:0:0:1:1,T04:凡藏:6:0:0:3:3,T05:靈藏:8:2:0:3:3,T06:靈藏:10:2:0:2:2,T07:玄藏:5:1:0:3:3,T08:凡藏:5:0:0:3:3,T09:靈藏:5:2:0:2:2,T10:玄藏:5:3:0:1:1,T11:靈藏:8:2:0:3:3,T12:玄藏:15:5:0:1:1','all approved grades/prices/caps');
SELECT pg_temp.checkit(NOT has_function_privilege('authenticated','farm_v2_terrace.tian_gong_debit_proof_at(uuid,uuid,uuid,text,timestamptz)','execute')
 AND NOT has_function_privilege('anon','farm_v2_terrace.tian_gong_redeem_at(uuid,uuid,text,integer,date,timestamptz)','execute'),'RPC roles denied direct writes');
INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed)
 SELECT ('30000000-0000-4000-8000-00000000000'||i)::uuid,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true
 FROM generate_series(1,3) i CROSS JOIN (VALUES (date '2026-12-14'),(date '2026-12-21')) d(w);
INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at)
 SELECT team_id,week_key,'31000000-0000-4000-8000-000000000001',(week_key+time '08:00') AT TIME ZONE 'Asia/Taipei'
 FROM farm_v2_terrace.week_runs WHERE week_key IN (date '2026-12-14',date '2026-12-21');
DO $$
DECLARE a uuid:='31000000-0000-4000-8000-000000000001'; a2 uuid:='31000000-0000-4000-8000-000000000002';
 t1 uuid:='30000000-0000-4000-8000-000000000001'; t2 uuid:='30000000-0000-4000-8000-000000000002';
 t3 uuid:='30000000-0000-4000-8000-000000000003'; missing uuid:=gen_random_uuid();
 at1 timestamptz:='2026-12-14 09:30+08'; w1 date:='2026-12-14'; w2 date:='2026-12-21';
 req uuid:=gen_random_uuid(); retry_use uuid:=gen_random_uuid(); r jsonb; x jsonb; before_z bigint; before_b bigint;
BEGIN
 x:=farm_v2_terrace.fruit_shop_balance_at(a,at1);before_z:=(x->>'zhuguo')::bigint;before_b:=(x->>'putiguo')::bigint;
 r:=farm_v2_terrace.tian_gong_redeem_at(a,req,'T02',5,w1,at1);
 PERFORM pg_temp.checkit(r->>'status'='ok' AND r->'charged'='{"zhuguo":60,"putiguo":15,"zaohuaguo":0}'::jsonb,'atomic first debit with stored spend');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,req,'T02',5,w1,at1)=r,'same request same payload replays exact receipt');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,req,'T02',4,w1,at1)->>'status'='request_conflict','same request different payload rejected');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T02',1,w1,at1)->>'status'='stock_unavailable','player weekly stock used only once');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a2,gen_random_uuid(),'T02',1,w1,at1)->>'status'='ok','another player has their own stock');
 x:=farm_v2_terrace.fruit_shop_balance_at(a,at1);
 PERFORM pg_temp.checkit((x->>'zhuguo')::bigint=before_z-60 AND (x->>'putiguo')::bigint=before_b-15,'legacy and new shops share exact wallet');
 PERFORM pg_temp.checkit(farm_v2_terrace.redeem_periodic_fruit_at(a,gen_random_uuid(),'protection-talisman',1,'41000000-0000-4000-8000-000000000001',at1)->>'status'='ok','existing protection purchase still works');
 BEGIN
  PERFORM farm_v2_terrace.redeem_periodic_fruit_at(a,req,'protection-talisman',1,'41000000-0000-4000-8000-000000000001',at1);
  RAISE EXCEPTION 'expected request conflict';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TIAN_GONG_REQUEST_CONFLICT' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.checkit((SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_protection_1h')=1,
 'colliding legacy order rollback restores native inventory, no duplicate');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T03',1,w1,at1)->>'status'='ok','buy permanent unused token');
 x:=farm_v2_terrace.tian_gong_status_at(a,'2026-12-21 04:59:59+08');
 PERFORM pg_temp.checkit(x->>'week_key'=w1::text AND (x->'items'->2->>'remaining_supply')::int=0,'04:59:59 Taipei still previous week');
 x:=farm_v2_terrace.tian_gong_status_at(a,'2026-12-21 05:00+08');
 PERFORM pg_temp.checkit(x->>'week_key'=w2::text AND (x->'items'->2->>'remaining_supply')::int=1
 AND (x->'items'->2->>'ledger_owned')::int=1,'05:00 resets stock but inventory survives');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T03',1,w1,'2026-12-21 05:00+08')->>'status'='period_changed','stale week not purchased accidentally');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T02',5,w2,'2026-12-21 05:00+08')->>'status'='ok','new weekly stock available from reset');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,retry_use,t1,'T03','2026-12-21 07:59+08')->>'status'='closed','closed play interval protected');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,retry_use,missing,'T03','2026-12-21 08:00+08')->>'status'='membership_required','cannot debit in a non-member team');
 r:=farm_v2_terrace.tian_gong_debit_proof_at(a,retry_use,t1,'T03','2026-12-21 08:00+08');
 PERFORM pg_temp.checkit(r->>'status'='ok' AND r->>'effects_enabled'='false' AND r->>'ledger_owned'='0','carry-over can debit, no effect claimed');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,retry_use,t1,'T03','2026-12-21 08:00+08')=r,'consume retry replays same record');
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,retry_use,t2,'T03','2026-12-21 08:00+08')->>'status'='request_conflict','reused key cannot move teams');
 FOR i IN 1..5 LOOP
  PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,gen_random_uuid(),(ARRAY[t1,t2,t3])[(i-1)%3+1],
   'T02','2026-12-21 08:01+08')->>'status'='ok','weekly shared usage '||i);
 END LOOP;
 PERFORM pg_temp.checkit(farm_v2_terrace.tian_gong_debit_proof_at(a,gen_random_uuid(),t3,'T02','2026-12-21 08:02+08')->>'status'='weekly_use_unavailable','sixth usage denied across three actual members despite remaining inventory');
 x:=farm_v2_terrace.tian_gong_status_at(a,'2026-12-28 05:00+08');
 PERFORM pg_temp.checkit(x->'items'->1->>'remaining_use'='5' AND x->'items'->1->>'ledger_owned'='5','weekly use resets without expiring unused stock');
END $$;
