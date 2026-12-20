-- Phase 2 contract: 天道事件獎勵入帳 and 共工神石正式 provider.
-- Runs after event-grant.sql, gonggong.sql (fixture provider) and gonggong-provider.sql.
SET search_path=farm_v2_terrace,public;
BEGIN;
CREATE FUNCTION pg_temp.expect(p_ok boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'PHASE2_PROOF_FAILED: %',p_label; END IF; END $$;

DO $event$
DECLARE
 t uuid:='64000000-0000-4000-8000-000000000001'; a uuid:='64000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08';
 rule record; r jsonb; rid uuid; replay jsonb; balance_creation int; expected_creation int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) SELECT t,w,1,slot,'soil' FROM generate_series(1,12) slot;
 PERFORM law_join_at(t,a,at1);

 -- 0. The catalogue is the approved 24 rows and only 天道賜恩 pays creation ×5.
 PERFORM pg_temp.expect((SELECT count(*) FROM event_reward_catalog)=24,'24 approved events');
 PERFORM pg_temp.expect((SELECT count(*) FROM event_reward_catalog WHERE kind='creation_self' AND amount=5)=1,'one event pays creation 5');
 PERFORM pg_temp.expect((SELECT idx FROM event_reward_catalog WHERE kind='creation_self' AND amount=5)=6
   AND (SELECT tier FROM event_reward_catalog WHERE kind='creation_self' AND amount=5)='descent','that event is 天道賜恩');

 -- 1. Every one of the 24 rows settles exactly as its approved label says.
 FOR rule IN SELECT * FROM event_reward_catalog ORDER BY tier,idx LOOP
   rid:=gen_random_uuid();
   r:=event_grant_at(t,a,rid,'ambient-01',at1,rule.tier,rule.idx);
   PERFORM pg_temp.expect(r->>'status'='granted','settled '||rule.tier||'-'||rule.idx||' '||coalesce(r::text,''));
   PERFORM pg_temp.expect(r->>'kind'=rule.kind AND (r->>'amount')::int=rule.amount,'label matches '||rule.tier||'-'||rule.idx);
   IF rule.kind='none' THEN
     PERFORM pg_temp.expect((r->>'marks')::int=0 AND (r->>'zhu')::int=0 AND (r->>'bodhi')::int=0
       AND (r->>'creation')::int=0,'天道降臨 pays nothing');
   ELSIF rule.kind IN ('marks_self','marks_team') THEN
     PERFORM pg_temp.expect((r->>'marks')::int=rule.amount,'marks paid '||rule.tier||'-'||rule.idx);
     PERFORM pg_temp.expect((r->>'creation')::int=0,'no creation from marks');
     PERFORM pg_temp.expect((SELECT count(*) FROM event_grants g WHERE g.source_actor=a AND g.request_id=rid
       AND g.marks=rule.amount)>=1,'marks stored in the event ledger');
   ELSIF rule.kind='zhu_self' THEN
     PERFORM pg_temp.expect((r->>'zhu')::int=rule.amount AND (r->>'creation')::int=0,'zhu only');
   ELSIF rule.kind='bodhi_self' THEN
     PERFORM pg_temp.expect((r->>'bodhi')::int=rule.amount AND (r->>'creation')::int=0,'bodhi only');
   ELSIF rule.kind='creation_self' THEN
     PERFORM pg_temp.expect((r->>'creation')::int=rule.amount,'creation only');
   ELSIF rule.kind='damage' THEN
     PERFORM pg_temp.expect((r->>'damaged')::int BETWEEN 0 AND rule.amount,'damage bounded');
   ELSE
     PERFORM pg_temp.expect((r->>'zhu')::int=rule.amount,'team fruit paid');
   END IF;
   -- One request id, one payout: a resend returns the stored receipt.
   replay:=event_grant_at(t,a,rid,'ambient-01',at1,rule.tier,rule.idx);
   PERFORM pg_temp.expect(replay=r,'replay returns the first receipt');
   PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE source_actor=a AND request_id=rid)=1,'replay pays once');
 END LOOP;

 -- 2. Creation fruit reaches the balance exactly for the three creation events.
 expected_creation:=(SELECT coalesce(sum(amount),0) FROM event_reward_catalog WHERE kind IN ('creation_self','all_team'));
 balance_creation:=(fruit_shop_balance_at(a,at1)->>'zaohuaguo')::int;
 PERFORM pg_temp.expect((SELECT count(*) FROM layer_clears WHERE team_id=t)=0,'the event walk never clears the layer');
 PERFORM pg_temp.expect(balance_creation=expected_creation,'balance carries exactly the creation events');
 PERFORM pg_temp.expect(expected_creation=10,'1 + 3 + 5 creation plus the 全隊三果 row');

 -- 3. 天道賜恩 is the only event that hands 造化果 ×5 to the triggerer.
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE creation=5)=1,'one row of creation 5');
 PERFORM pg_temp.expect((SELECT actor_id FROM event_grants WHERE creation=5)=a,'paid to the triggerer');

 -- 3b. The seat ledger never receives free marks: law_seat_day stays empty.
 PERFORM pg_temp.expect((SELECT count(*) FROM law_seat_day WHERE team_id=t)=0,'law_seat_day untouched by events');
 -- 4. An aborted grant leaves neither row nor fruit.
 BEGIN
   PERFORM event_grant_at(t,a,'64000000-0000-4000-8000-000000000199'::uuid,'ambient-02',at1,'descent',6);
   RAISE EXCEPTION 'ROLLBACK_ME';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE request_id='64000000-0000-4000-8000-000000000199')=0,'aborted grant wrote nothing');
 PERFORM pg_temp.expect((fruit_shop_balance_at(a,at1)->>'zaohuaguo')::int=balance_creation,'aborted grant paid nothing');
END $event$;

DO $gonggong$
DECLARE
 t uuid:='65000000-0000-4000-8000-000000000001'; a uuid:='65000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08';
 r jsonb; again jsonb; power int; taps int; seeded int; left_barrier int;
BEGIN
 -- Platform inputs the provider reads: six active lands, no pets, no friends.
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{"owned":[]}','{}') ON CONFLICT DO NOTHING;
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,id,'owned',true FROM generate_series(1,6) id ON CONFLICT DO NOTHING;

 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,13,735);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) VALUES(t,w,1,1,'soil');
 PERFORM law_join_at(t,a,at1);

 -- 5. The barrier starts at the approved total, not at a QA fixture value.
 r:=gonggong_commit_at(t,a,'65000000-0000-4000-8000-000000000101'::uuid,w,at1);
 PERFORM pg_temp.expect(r->>'status'='ok','gonggong commit ok '||coalesce(r::text,''));
 power:=(r->>'power')::int; taps:=(r->>'qualified_taps')::int;
 PERFORM pg_temp.expect(taps=3,'three qualified taps left');
 PERFORM pg_temp.expect(power BETWEEN 34 AND 38,'power is 30 + the three free land bonuses, not a fixed 136');
 PERFORM pg_temp.expect((r->>'damage')::int=power*taps,'damage is power times qualified taps');
 PERFORM pg_temp.expect((r->>'marks')::int=0,'共工 pays no marks');
 SELECT barrier INTO left_barrier FROM gonggong_barrier WHERE team_id=t;
 PERFORM pg_temp.expect(left_barrier=142860-power*taps,'barrier seeded at 142860 and lowered once');
 PERFORM pg_temp.expect((r->>'barrier_left')::int=left_barrier,'receipt reports the stored barrier');

 -- 6. Replay pays nothing and reports the same receipt.
 again:=gonggong_commit_at(t,a,'65000000-0000-4000-8000-000000000101'::uuid,w,at1);
 PERFORM pg_temp.expect(again=r,'commit replay returns the first receipt');
 PERFORM pg_temp.expect((SELECT barrier FROM gonggong_barrier WHERE team_id=t)=left_barrier,'replay lowers nothing');

 -- 7. Spending the day's qualified taps closes the stone.
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM pg_temp.expect(gonggong_commit_at(t,a,gen_random_uuid(),w,at1)->>'status'='daily_limit','daily limit closes the stone');
END $gonggong$;
COMMIT;
SELECT 'TERRACE_PHASE2_CONTRACT_OK' AS result;
