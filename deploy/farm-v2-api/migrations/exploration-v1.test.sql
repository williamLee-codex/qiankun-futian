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

-- Two independent sessions are forced to queue on the actual per-actor lock.
-- The main test session releases only once both backend sessions are waiting.
INSERT INTO public.farm_v2_player_state VALUES
('44444444-4444-4444-8444-444444444444','{"workshop":{"pots":[],"materials":{}}}',now()),
('55555555-5555-4555-8555-555555555555','{"workshop":{"pots":[],"materials":{}}}',now());
SELECT dblink_connect('guide_a','host=127.0.0.1 port=55439 user=postgres dbname=postgres application_name=exploration_guide_a');
SELECT dblink_connect('guide_b','host=127.0.0.1 port=55439 user=postgres dbname=postgres application_name=exploration_guide_b');
SELECT pg_advisory_lock(hashtextextended('exploration:44444444-4444-4444-8444-444444444444',0));
SELECT dblink_send_query('guide_a',$q$SELECT farm_v2_exploration.collect('44444444-4444-4444-8444-444444444444','ch1-guide-01','44444444-4444-4444-8444-444444444441')$q$);
SELECT dblink_send_query('guide_b',$q$SELECT farm_v2_exploration.collect('44444444-4444-4444-8444-444444444444','ch1-guide-01','44444444-4444-4444-8444-444444444442')$q$);
DO $$
DECLARE waiting int; attempts int:=0;
BEGIN
 LOOP
  PERFORM pg_stat_clear_snapshot();
  SELECT count(*) INTO waiting FROM pg_stat_activity WHERE application_name IN ('exploration_guide_a','exploration_guide_b') AND wait_event_type='Lock' AND wait_event='advisory';
  EXIT WHEN waiting=2;
  attempts:=attempts+1; ASSERT attempts<100,'both collection sessions must be concurrently waiting'; PERFORM pg_sleep(0.05);
 END LOOP;
 RAISE NOTICE 'PASS: both collection sessions concurrently wait on actor lock';
END $$;
SELECT pg_advisory_unlock(hashtextextended('exploration:44444444-4444-4444-8444-444444444444',0));
CREATE TEMP TABLE guide_race(result jsonb);
INSERT INTO guide_race SELECT * FROM dblink_get_result('guide_a') AS t(result jsonb);
INSERT INTO guide_race SELECT * FROM dblink_get_result('guide_b') AS t(result jsonb);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM guide_race WHERE result->>'status'='collected')=2;
 ASSERT (SELECT count(*) FROM guide_race WHERE jsonb_array_length(result->'collected')=1)=2;
 ASSERT (SELECT count(*) FROM farm_v2_exploration.collected WHERE actor='44444444-4444-4444-8444-444444444444' AND guide_id='ch1-guide-01')=1;
 RAISE NOTICE 'PASS: simultaneous collection distinct request IDs: exactly one collection record';
END $$;
SELECT dblink_disconnect('guide_a'); SELECT dblink_disconnect('guide_b');

-- One available token, two competing selections and distinct request IDs.
INSERT INTO farm_v2_exploration.choice_stock VALUES('55555555-5555-4555-8555-555555555555','earth',1);
SELECT dblink_connect('choice_a','host=127.0.0.1 port=55439 user=postgres dbname=postgres application_name=exploration_choice_a');
SELECT dblink_connect('choice_b','host=127.0.0.1 port=55439 user=postgres dbname=postgres application_name=exploration_choice_b');
SELECT pg_advisory_lock(hashtextextended('exploration:55555555-5555-4555-8555-555555555555',0));
SELECT dblink_send_query('choice_a',$q$SELECT farm_v2_exploration.choose('55555555-5555-4555-8555-555555555555','earth',1,'55555555-5555-4555-8555-555555555551')$q$);
SELECT dblink_send_query('choice_b',$q$SELECT farm_v2_exploration.choose('55555555-5555-4555-8555-555555555555','earth',6,'55555555-5555-4555-8555-555555555552')$q$);
DO $$
DECLARE waiting int; attempts int:=0;
BEGIN
 LOOP
  PERFORM pg_stat_clear_snapshot();
  SELECT count(*) INTO waiting FROM pg_stat_activity WHERE application_name IN ('exploration_choice_a','exploration_choice_b') AND wait_event_type='Lock' AND wait_event='advisory';
  EXIT WHEN waiting=2;
  attempts:=attempts+1; ASSERT attempts<100,'both choice sessions must be concurrently waiting'; PERFORM pg_sleep(0.05);
 END LOOP;
 RAISE NOTICE 'PASS: both choice sessions concurrently wait on actor lock';
END $$;
SELECT pg_advisory_unlock(hashtextextended('exploration:55555555-5555-4555-8555-555555555555',0));
CREATE TEMP TABLE choice_race(result jsonb);
INSERT INTO choice_race SELECT * FROM dblink_get_result('choice_a') AS t(result jsonb);
INSERT INTO choice_race SELECT * FROM dblink_get_result('choice_b') AS t(result jsonb);
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM choice_race WHERE result->>'status'='redeemed')=1;
 ASSERT (SELECT count(*) FROM choice_race WHERE result->>'status'='missing_item')=1;
 ASSERT (SELECT quantity FROM farm_v2_exploration.choice_stock WHERE actor='55555555-5555-4555-8555-555555555555' AND grade='earth')=0;
 ASSERT (SELECT count(*) FROM farm_v2_exploration.choice_spends WHERE actor='55555555-5555-4555-8555-555555555555')=1;
 ASSERT (SELECT jsonb_array_length(warehouse_state#>'{workshop,pots}') FROM public.farm_v2_player_state WHERE user_id='55555555-5555-4555-8555-555555555555')=1;
 ASSERT (SELECT warehouse_state#>'{workshop,pots,0}' FROM public.farm_v2_player_state WHERE user_id='55555555-5555-4555-8555-555555555555')=(SELECT result->'reward' FROM choice_race WHERE result->>'status'='redeemed');
 RAISE NOTICE 'PASS: simultaneous choices distinct request IDs and one token: exactly one redeemed, one missing_item, one pot';
END $$;
SELECT dblink_disconnect('choice_a'); SELECT dblink_disconnect('choice_b');
