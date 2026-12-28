DO $$
DECLARE a text:='11111111-1111-4111-8111-111111111111'; b text:='22222222-2222-4222-8222-222222222222'; g record; c record; d text; s int; response jsonb; id uuid; n int;
BEGIN
 ASSERT farm_v2_exploration.claim(a,'ch1-chest-01',gen_random_uuid())->>'status'='not_ready';
 ASSERT farm_v2_exploration.collect(a,'ch3-guide-01',gen_random_uuid())->>'status'='invalid_guide';
 ASSERT farm_v2_exploration.read('bad')->>'status'='unverified_identity';
 ASSERT (SELECT count(*) FROM farm_v2_exploration.guides)=48;
 FOR g IN SELECT guide_id FROM farm_v2_exploration.guides LOOP
  id:=gen_random_uuid(); ASSERT farm_v2_exploration.collect(a,g.guide_id,id)->>'status'='collected';
  ASSERT farm_v2_exploration.collect(a,g.guide_id,id)->>'status'='collected';
 END LOOP;
 ASSERT jsonb_array_length(farm_v2_exploration.read(a)->'collected')=48;
 ASSERT jsonb_array_length(farm_v2_exploration.read(b)->'collected')=0;
 -- failure rollback with balances and claim receipts untouched
 PERFORM set_config('fixture.fail_core','true',true);
 BEGIN PERFORM farm_v2_exploration.claim(a,'ch1-chest-05',gen_random_uuid()); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='FIXTURE_CORE_FAIL'; END;
 ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_exploration.claims WHERE chest_id='ch1-chest-05');
 ASSERT NOT EXISTS(SELECT 1 FROM farm_v2_bank.ledger);
 PERFORM set_config('fixture.fail_core','false',true);
 FOR c IN SELECT chest_id FROM farm_v2_exploration.chests LOOP
  id:=gen_random_uuid(); ASSERT farm_v2_exploration.claim(a,c.chest_id,id)->>'status'='claimed';
  ASSERT farm_v2_exploration.claim(a,c.chest_id,gen_random_uuid())->>'status'='already_claimed';
 END LOOP;
 ASSERT (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=a::uuid)=730;
 ASSERT (SELECT free FROM public.core_fixture WHERE user_id=a::uuid)=8;
 ASSERT (SELECT paid FROM public.core_fixture WHERE user_id=a::uuid)=0;
 ASSERT (SELECT sum(quantity) FROM public.farm_v2_consumable_balances WHERE user_id=a)=6;
 ASSERT (SELECT sum(quantity) FROM farm_v2_exploration.choice_stock WHERE actor=a::uuid)=5;
 ASSERT (SELECT (warehouse_state#>>ARRAY['workshop','materials',U&'\860A\9748\7802'])::int FROM public.farm_v2_player_state WHERE user_id=a)=10;
 ASSERT (SELECT (warehouse_state#>>ARRAY['workshop','materials',U&'\4E5D\9704\7389\9AD3'])::int FROM public.farm_v2_player_state WHERE user_id=a)=10;
 -- independent choice combinations, seed fixture stock solely for test
 FOREACH d IN ARRAY ARRAY['yellow','mystic','earth'] LOOP
 INSERT INTO farm_v2_exploration.choice_stock VALUES(b::uuid,d,6);
 FOR s IN 1..6 LOOP id:=gen_random_uuid(); response:=farm_v2_exploration.choose(b,d,s,id); ASSERT response->>'status'='redeemed'; ASSERT (response#>>'{reward,species}')::int=s;
 ASSERT farm_v2_exploration.choose(b,d,s,id)->>'status'='already_redeemed';
 ASSERT farm_v2_exploration.choose(b,d,1+(s%6),id)->>'status'='request_conflict';
 END LOOP; ASSERT farm_v2_exploration.choose(b,d,1,gen_random_uuid())->>'status'='missing_item'; END LOOP;
 ASSERT (SELECT jsonb_array_length(warehouse_state#>'{workshop,pots}') FROM public.farm_v2_player_state WHERE user_id=b)=18;
 ASSERT NOT has_function_privilege('authenticated','farm_v2_exploration.claim(text,text,uuid)','EXECUTE');
 RAISE NOTICE 'PASS: 48 collections/replays, 12 chests/replays, exact grants, 18 choices/replays/conflicts, rollback, actor isolation, ACL';
END $$;

CREATE EXTENSION dblink;
INSERT INTO public.farm_v2_player_state VALUES('33333333-3333-4333-8333-333333333333','{"workshop":{"pots":[],"materials":{}}}',now());
SELECT farm_v2_exploration.collect('33333333-3333-4333-8333-333333333333','ch1-guide-01',gen_random_uuid());
SELECT farm_v2_exploration.collect('33333333-3333-4333-8333-333333333333','ch1-guide-02',gen_random_uuid());
SELECT dblink_connect('race_a','host=127.0.0.1 port=55439 user=postgres dbname=postgres');
SELECT dblink_connect('race_b','host=127.0.0.1 port=55439 user=postgres dbname=postgres');
SELECT dblink_send_query('race_a',$q$SELECT farm_v2_exploration.claim('33333333-3333-4333-8333-333333333333','ch1-chest-01',gen_random_uuid())$q$);
SELECT dblink_send_query('race_b',$q$SELECT farm_v2_exploration.claim('33333333-3333-4333-8333-333333333333','ch1-chest-01',gen_random_uuid())$q$);
CREATE TEMP TABLE race_results(result jsonb);
INSERT INTO race_results SELECT * FROM dblink_get_result('race_a') AS t(result jsonb);
INSERT INTO race_results SELECT * FROM dblink_get_result('race_b') AS t(result jsonb);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM race_results WHERE result->>'status'='claimed')=1;
 ASSERT (SELECT count(*) FROM race_results WHERE result->>'status'='already_claimed')=1;
 ASSERT (SELECT balance FROM farm_v2_bank.wallets WHERE user_id='33333333-3333-4333-8333-333333333333')=10;
 RAISE NOTICE 'PASS: simultaneous claim same chest distinct request IDs: exactly one grant';
END $$;
SELECT dblink_disconnect('race_a'); SELECT dblink_disconnect('race_b');
