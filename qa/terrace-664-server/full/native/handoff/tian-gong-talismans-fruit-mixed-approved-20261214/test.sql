CREATE FUNCTION pg_temp.fail_mixed_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'SYNTHETIC_MIXED_GRANT_FAILURE'; END $$;
SELECT pg_temp.good((SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry
 WHERE actor_id='31000000-0000-4000-8000-000000000006' AND fruit='zhuguo')=16,'0.8 previous carry migrates exactly, no wallet credit');
DO $$
DECLARE a uuid; b uuid; c uuid; d uuid; e uuid; f uuid; g uuid;
 t1 uuid; t2 uuid; t3 uuid; t4 uuid; t5 uuid; t6 uuid; t7 uuid;
 ids uuid[]; teams uuid[]; l int; w date:='2026-12-14'; ts timestamptz:='2026-12-14 09:00+08';
 before_z int; before_b int; rr jsonb; seed double precision; k uuid; r jsonb; inv jsonb; before_use int;
BEGIN
 ids:=ARRAY(SELECT ('31000000-0000-4000-8000-00000000000'||i)::uuid FROM generate_series(1,6) i);
 teams:=ARRAY(SELECT ('30000000-0000-4000-8000-00000000000'||i)::uuid FROM generate_series(1,7) i);
 a:=ids[1];b:=ids[2];c:=ids[3];d:=ids[4];e:=ids[5];f:=ids[6];g:=ids[1];
 t1:=teams[1];t2:=teams[2];t3:=teams[3];t4:=teams[4];t5:=teams[5];t6:=teams[6];t7:=teams[7];
 UPDATE farm_v2_terrace.layer_rules SET zhu=20 WHERE layer=3; -- controlled synthetic 20-base test
 FOR i IN 1..7 LOOP
  l:=(ARRAY[3,1,2,4,1,1,13])[i];
  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
  VALUES(teams[i],w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,l,CASE WHEN l=13 THEN 735 ELSE 19 END);
  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at)
  VALUES(teams[i],w,ids[CASE WHEN i<=6 THEN i ELSE 1 END],ts);
  IF l<13 THEN INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES(teams[i],w,l,1,'soil'); END IF;
 END LOOP;
 FOR i IN 1..4 LOOP
  INSERT INTO farm_v2_terrace.treasure_ownership(actor_id,piece,acquired_at)
  VALUES(ids[i],CASE WHEN i=4 THEN '02' ELSE '01' END,ts);
  PERFORM pg_temp.good(farm_v2_terrace.set_treasure_at(ids[i],gen_random_uuid(),1,CASE WHEN i=4 THEN '02' ELSE '01' END,ts)->>'status'='ok',
   'native isolated treasure displays '||i);
 END LOOP;
 PERFORM farm_v2_terrace.tian_gong_redeem_at(a,gen_random_uuid(),'T07',2,w,ts);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(b,gen_random_uuid(),'T08',1,w,ts);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(d,gen_random_uuid(),'T08',1,w,ts);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(e,gen_random_uuid(),'T08',2,w,ts);
 PERFORM farm_v2_terrace.tian_gong_redeem_at(f,gen_random_uuid(),'T08',1,w,ts);
 inv:=farm_v2_terrace.tian_gong_native_bag(a);
 SELECT count(*) INTO before_use FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=a;
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,gen_random_uuid(),t7,13::smallint,'T07',ts);
 PERFORM pg_temp.good(r->>'status'='buzhou_talisman_unavailable' AND inv=farm_v2_terrace.tian_gong_native_bag(a)
 AND before_use=(SELECT count(*) FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=a),
 'real layer 13 refuses pending T07 before bag and quota');
 k:=gen_random_uuid();
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t1,3::smallint,'T07',ts);
 PERFORM pg_temp.good(r->>'activation'='queued' AND r->>'native_owned'='1','T07 overlaps +5% knowingly with real native debit');
 PERFORM pg_temp.good(farm_v2_terrace.tian_gong_activate_fruit_at(a,k,t1,3::smallint,'T07',ts)=r,'activation receipt replay no duplicate use');
 FOR i IN 0..100 LOOP
  seed:=i::double precision/100; PERFORM setseed(seed);
  IF random()<0.30 AND random()<0.5 THEN EXIT; END IF;
 END LOOP;
 PERFORM setseed(seed);
 before_z:=(farm_v2_terrace.fruit_shop_balance_at(a,ts)->>'zhuguo')::int;
 k:=gen_random_uuid();
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at,active) VALUES(t1,w,c,ts,false);
 CREATE TRIGGER fail_mixed_test BEFORE INSERT ON farm_v2_terrace.tian_gong_fruit_receipts
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_mixed_grant();
 BEGIN
  PERFORM farm_v2_terrace.hit_at(t1,a,k,3,1,ts);
  RAISE EXCEPTION 'expected grant failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SYNTHETIC_MIXED_GRANT_FAILURE' THEN RAISE; END IF; END;
 DROP TRIGGER fail_mixed_test ON farm_v2_terrace.tian_gong_fruit_receipts;
 PERFORM pg_temp.good((farm_v2_terrace.fruit_shop_balance_at(a,ts)->>'zhuguo')::int=before_z
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.layer_clears WHERE team_id=t1 AND week_key=w AND layer=3)
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=a),
  'mixed grant failure rolls back hit, all currency and fractional credit together');
 PERFORM setseed(seed);
 r:=farm_v2_terrace.hit_at(t1,a,k,3,1,ts);
 PERFORM pg_temp.good(NOT EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t1 AND week_key=w AND layer=3 AND actor_id=c)
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t1 AND week_key=w AND layer=3 AND actor_id=c),
  'inactive qualifying-looking treasure owner with no base grant gets no bonus');
 SELECT receipt INTO rr FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t1 AND week_key=w AND layer=3 AND actor_id=a;
 PERFORM pg_temp.good((farm_v2_terrace.fruit_shop_balance_at(a,ts)->>'zhuguo')::int=before_z+41
 AND rr#>>'{breakdown,zhuguo,t07_base_only}'='20' AND rr#>>'{breakdown,zhuguo,bonus}'='21',
 '20 base + 1 treasure + 20 T07 = 41, not 42');
 PERFORM pg_temp.good(farm_v2_terrace.hit_at(t1,a,k,3,1,ts)=r
 AND (farm_v2_terrace.fruit_shop_balance_at(a,ts)->>'zhuguo')::int=before_z+41,'retry does not award same mixed fruit twice');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(b,gen_random_uuid(),t2,1::smallint,'T08',ts);
 PERFORM pg_temp.good(r->>'native_owned'='0','T08 + exact same fruit treasure allowed and consumed');
 before_z:=(farm_v2_terrace.fruit_shop_balance_at(b,ts)->>'zhuguo')::int;
 PERFORM farm_v2_terrace.hit_at(t2,b,gen_random_uuid(),1,1,ts);
 PERFORM pg_temp.good((farm_v2_terrace.fruit_shop_balance_at(b,ts)->>'zhuguo')::int=before_z+8
  AND (SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=b AND fruit='zhuguo')=2,
  'same fruit 6 base × 35% gives 2 bonus + 0.1 exact, no multiplicative overlap');
 PERFORM farm_v2_terrace.hit_at(t3,c,gen_random_uuid(),2,1,ts);
 SELECT receipt INTO rr FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t3 AND week_key=w AND layer=2 AND actor_id=c;
 PERFORM pg_temp.good(rr->>'outcome'='treasure_only' AND rr#>>'{breakdown,zhuguo,bonus}'='0'
  AND (SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=c AND fruit='zhuguo')=8,
  'native treasure without any talisman applied once, 8×5% yields 0.4');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(d,gen_random_uuid(),t4,4::smallint,'T08',ts);
 PERFORM farm_v2_terrace.hit_at(t4,d,gen_random_uuid(),4,1,ts);
 PERFORM pg_temp.good((SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=d AND fruit='putiguo')=3
  AND (SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=d AND fruit='zhuguo')=12,
  'different-fruit treasure 3×5%=0.15 and talisman 12×30%=3.6 stay separate');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(e,gen_random_uuid(),t5,1::smallint,'T08',ts);
 PERFORM farm_v2_terrace.hit_at(t5,e,gen_random_uuid(),1,1,ts);
 PERFORM pg_temp.good((SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=e AND fruit='zhuguo')=16,
 'standalone T08 6×.30 gives 1 credited and .8 retained exactly');
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES(t5,w,2,1,'soil');
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(e,gen_random_uuid(),t5,2::smallint,'T08',ts);
 PERFORM farm_v2_terrace.hit_at(t5,e,gen_random_uuid(),2,1,ts);
 PERFORM pg_temp.good((SELECT zhu FROM farm_v2_terrace.tian_gong_fruit_receipts WHERE team_id=t5 AND week_key=w AND layer=2 AND actor_id=e)=3
  AND (SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=e AND fruit='zhuguo')=4,
  'standalone second T08 gives 3 + .2 carry, no ceiling');
 -- A player with a preserved old queue may leave and re-enter same-layer fixture, but cannot receive that expired effect.
 r:=farm_v2_terrace.tian_gong_activate_fruit_at(f,gen_random_uuid(),t6,1::smallint,'T08',ts);
 UPDATE farm_v2_terrace.tian_gong_fruit_queue SET expired_at=ts WHERE team_id=t6 AND week_key=w AND actor_id=f;
 before_z:=(farm_v2_terrace.fruit_shop_balance_at(f,ts)->>'zhuguo')::int;
 PERFORM farm_v2_terrace.hit_at(t6,f,gen_random_uuid(),1,1,ts);
 PERFORM pg_temp.good((farm_v2_terrace.fruit_shop_balance_at(f,ts)->>'zhuguo')::int=before_z+6
  AND (SELECT twentieths FROM farm_v2_terrace.tian_gong_fruit_carry WHERE actor_id=f AND fruit='zhuguo')=16
  AND (farm_v2_terrace.tian_gong_native_bag(f)#>>'{items,farm_tian_gong_t08}')='0',
  'expired queue grants no talisman bonus, no refund; previous fractional carry survives');
END $$;
