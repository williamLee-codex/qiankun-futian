CREATE FUNCTION pg_temp.good(x boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF x IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',msg; END IF; RAISE NOTICE 'PASS %',msg;END $$;
CREATE FUNCTION pg_temp.fail_bonus() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'LATE_BONUS_FAILURE';END $$;
DO $$
DECLARE a uuid:='31000000-0000-4000-8000-000000000001'; other uuid:='31000000-0000-4000-8000-000000000002'; denied uuid:='31000000-0000-4000-8000-000000000003';
 t uuid:='30000000-0000-4000-8000-000000000001'; t2 uuid:='30000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08'; r jsonb; k uuid; clear_key uuid; z0 int; b0 int; c0 int;
 qrec record; hitn bigint; seed double precision; l int; rr jsonb;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress) VALUES
 (t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,19),
 (t2,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,7,274);
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at,active) VALUES
 (t,w,a,at1,true),(t,w,other,at1,true),(t,w,denied,at1,true),(t2,w,a,at1,true);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 VALUES(t,w,1,1,'soil'),(t,w,2,1,'soil'),(t,w,3,1,'soil'),(t,w,9,1,'soil'),(t,w,10,1,'soil'),(t2,w,7,1,'soil');
 FOREACH l IN ARRAY ARRAY[7,8,9,10] LOOP
  r:=farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T'||lpad(l::text,2,'0'),1,w,at1);
  PERFORM pg_temp.good(r->>'native_bag_connected'='true','buy into real bag '||l);
 END LOOP;
 PERFORM farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T08',1,w,at1);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(denied,gen_random_uuid(),'T08',1,w,at1);
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,2::smallint,'T08',at1)->>'status'='wrong_layer','wrong layer denied');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,1::smallint,'T09',at1)->>'status'='no_eligible_fruit','zero base target denied before debit');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(other,gen_random_uuid(),t2,7::smallint,'T07',at1)->>'status'='membership_required','wrong team denied');
 INSERT INTO farm_v2_terrace.treasure_ownership(actor_id,piece,acquired_at) VALUES(a,'01',at1);
 k:=gen_random_uuid();
 CREATE TRIGGER synthetic_fail_queue BEFORE INSERT ON farm_v2_terrace.tian_gong_fruit_queue FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_bonus();
 BEGIN
  PERFORM farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t,1::smallint,'T08',at1);
  RAISE EXCEPTION 'expected late queue failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LATE_BONUS_FAILURE' THEN RAISE; END IF; END;
 DROP TRIGGER synthetic_fail_queue ON farm_v2_terrace.tian_gong_fruit_queue;
 PERFORM pg_temp.good((farm_v2_terrace.tian_gong_native_bag(a)->'items'->>'farm_tian_gong_t08')='2'
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=a AND request_id=k)
  AND NOT EXISTS(SELECT FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND source_key=k::text),
  'late queue failure returns native talisman and reverses weekly use and ledger');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t,1::smallint,'T08',at1);
 PERFORM pg_temp.good(r->>'activation'='queued' AND r->>'native_owned'='1','queue exact current layer and debit one native item');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t,1::smallint,'T08',at1)=r,'queue replay no bag debit');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,1::smallint,'T07',at1)->>'status'='layer_talisman_already_queued','one of T07–T10 per actor/team/layer');
 BEGIN
  PERFORM farm_v2_terrace.set_treasure_at(a,gen_random_uuid(),1,'01',at1);
  RAISE EXCEPTION 'expected pending overlap prevent display';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TIAN_GONG_MIXED_TREASURE_POLICY_PENDING' THEN RAISE; END IF; END;
 PERFORM pg_temp.good(true,'prevent newly overlapping treasure before it invalidates pending effect');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(denied,gen_random_uuid(),t,1::smallint,'T08',at1);
 PERFORM pg_temp.good(r->>'activation'='queued','second actor independently queued');
 UPDATE farm_v2_terrace.members SET active=false WHERE team_id=t AND week_key=w AND actor_id=denied;
 z0:=(farm_v2_terrace.fruit_shop_balance_at(a,at1)->>'zhuguo')::int;
 clear_key:=gen_random_uuid();
 CREATE TRIGGER synthetic_fail_bonus BEFORE INSERT ON farm_v2_terrace.tian_gong_fruit_receipts FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_bonus();
 BEGIN
  PERFORM farm_v2_terrace.hit_at(t,a,clear_key,1::smallint,1::smallint,at1);
  RAISE EXCEPTION 'expected late fruit failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LATE_BONUS_FAILURE' THEN RAISE; END IF; END;
 DROP TRIGGER synthetic_fail_bonus ON farm_v2_terrace.tian_gong_fruit_receipts;
 PERFORM pg_temp.good(z0=(farm_v2_terrace.fruit_shop_balance_at(a,at1)->>'zhuguo')::int
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.layer_clears WHERE team_id=t AND week_key=w)
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a)
  AND (SELECT damage FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w AND layer=1 AND slot=1)=0,
  'late bonus error rolls back hit, base grant, carry and balance; prior activation remains queued');
 r:=farm_v2_terrace.hit_at(t,a,clear_key,1::smallint,1::smallint,at1);
 PERFORM pg_temp.good((farm_v2_terrace.fruit_shop_balance_at(a,at1)->>'zhuguo')::int=z0+7
  AND (SELECT tenths=8 FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a AND fruit='zhuguo'),
  '6×30%=1 fruit stays in spendable wallet and 0.8 carries');
 PERFORM pg_temp.good(farm_v2_terrace.hit_at(t,a,clear_key,1::smallint,1::smallint,at1)=r AND
  (SELECT count(*) FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t AND week_key=w)=1,
  'same hit replay creates no fruit receipt twice; denied/inactive actor receives none');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,2::smallint,'T08',at1);
 PERFORM pg_temp.good(r->>'activation'='queued','new layer independent');
 PERFORM farm_v2_terrace.hit_at(t,a,gen_random_uuid(),2::smallint,1::smallint,at1);
 PERFORM pg_temp.good((SELECT zhu FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t AND week_key=w AND layer=2 AND actor_id=a)=3
  AND (SELECT tenths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a AND fruit='zhuguo')=2,
  '8×30% + 0.8 = 3 credited, 0.2 carried instead of ceiling');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,3::smallint,'T09',at1);
 PERFORM pg_temp.good(r->>'activation'='queued','T09 queues for positive Bodhi');
 PERFORM farm_v2_terrace.hit_at(t,a,gen_random_uuid(),3::smallint,1::smallint,at1);
 PERFORM pg_temp.good((SELECT bodhi=0 FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t AND week_key=w AND layer=3 AND actor_id=a)
  AND (SELECT tenths=6 FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a AND fruit='putiguo'),
  '2×30% contributes 0.6 Bodhi, no automatic round-up and separate from Zhu');
 UPDATE farm_v2_terrace.week_runs SET layer=9 WHERE team_id=t AND week_key=w;
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,9::smallint,'T10',at1);
 PERFORM pg_temp.good(r->>'activation'='queued','T10 queues positive Creation');
 PERFORM farm_v2_terrace.hit_at(t,other,gen_random_uuid(),9::smallint,1::smallint,at1);
 PERFORM pg_temp.good((SELECT creation=0 FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t AND week_key=w AND layer=9 AND actor_id=a)
  AND (SELECT tenths=6 FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a AND fruit='zaohuaguo'),
  'teammate final hit still applies personal T10 and carries 0.6 Creation');
 k:=gen_random_uuid();
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t2,7::smallint,'T07',at1);
 PERFORM pg_temp.good(r->>'activation'='queued','T07 explicitly queued in team B');
 PERFORM pg_temp.good(NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t2 AND actor_id=a),
 'team A clear does not consume team B pending queue');
 FOR l IN 0..100 LOOP
  seed:=l::double precision/100;
  PERFORM setseed(seed);
  IF random()<0.30 THEN EXIT; END IF;
 END LOOP;
 PERFORM setseed(seed);
 PERFORM farm_v2_terrace.hit_at(t2,a,gen_random_uuid(),7::smallint,1::smallint,'2026-12-15 09:00+08');
 SELECT * INTO qrec FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t2 AND week_key=w AND layer=7 AND actor_id=a;
 PERFORM pg_temp.good(qrec.receipt->>'outcome'='doubled' AND
  ((qrec.zhu=0 AND qrec.bodhi=5 AND qrec.creation=0) OR (qrec.zhu=0 AND qrec.bodhi=0 AND qrec.creation=1)),
  'seeded T07 success doubles exactly one actually positive type, not zero Zhu');
 PERFORM pg_temp.good(farm_v2_terrace.set_treasure_at(a,gen_random_uuid(),1,'01','2026-12-15 09:01+08')->>'status'='ok',
  'existing treasured fruit behavior remains available after queued layers resolve');
 UPDATE farm_v2_terrace.week_runs SET layer=11 WHERE team_id=t AND week_key=w;
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t,11::smallint,'T08','2026-12-15 09:02+08');
 PERFORM pg_temp.good(r->>'status'='mixed_treasure_policy_pending' AND NOT EXISTS(
  SELECT FROM farm_v2_terrace.tian_gong_fruit_queue WHERE team_id=t AND week_key=w AND layer=11 AND actor_id=a),
  'active overlapping treasure fails closed before any queue/debit');
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES (t2,w,other,at1);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(other,gen_random_uuid(),'T07',2,w,at1);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES (t2,w,8,1,'soil'),(t2,w,9,1,'soil');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(other,gen_random_uuid(),t2,8::smallint,'T07','2026-12-15 09:05+08');
 FOR l IN 0..100 LOOP
  seed:=l::double precision/100; PERFORM setseed(seed);
  IF random()>=0.30 THEN EXIT; END IF;
 END LOOP;
 PERFORM setseed(seed);
 PERFORM farm_v2_terrace.hit_at(t2,other,gen_random_uuid(),8,1,'2026-12-15 09:05+08');
 PERFORM pg_temp.good((SELECT receipt->>'outcome'='no_bonus' AND zhu+bodhi+creation=0
  FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t2 AND week_key=w AND layer=8 AND actor_id=other),
  'T07 failed roll preserves base grant with no bonus');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(other,gen_random_uuid(),t2,9::smallint,'T07','2026-12-15 09:06+08');
 PERFORM pg_temp.good(r->>'activation'='queued','prior week T07 still pending before week change');
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress) VALUES
 (t2,date '2026-12-21',ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,9,404);
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES
 (t2,date '2026-12-21',other,'2026-12-21 08:00+08');
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 VALUES(t2,date '2026-12-21',9,1,'soil');
 PERFORM farm_v2_terrace.hit_at(t2,other,gen_random_uuid(),9,1,'2026-12-21 08:00+08');
 PERFORM pg_temp.good((SELECT creation=2 FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t2 AND week_key='2026-12-21' AND layer=9 AND actor_id=other),
  'new week same layer really granted its ordinary fruit, old queue ignored');
 PERFORM pg_temp.good(NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_receipts f WHERE f.week_key<>w),
  'grant receipts match exact run week only');
END $$;
