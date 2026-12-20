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
 i int; r jsonb; first_receipt jsonb; granted int:=0; none_count int:=0; marks_before int; progress_before int;
 balance_before int; balance_after int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) SELECT t,w,1,slot,'soil' FROM generate_series(1,10) slot;
 PERFORM law_join_at(t,a,at1);
 SELECT coalesce(sum(marks),0) INTO marks_before FROM law_seat_day WHERE team_id=t;
 progress_before:=(SELECT effective_progress FROM week_runs WHERE team_id=t);
 balance_before:=(fruit_shop_balance_at(a,at1)->>'zaohuaguo')::int;

 -- 1. A roll is recorded once per request id and never pays twice.
 r:=event_grant_at(t,a,'64000000-0000-4000-8000-000000000101'::uuid,'ambient-01',at1);
 PERFORM pg_temp.expect(r->>'status' IN ('none','granted'),'event answer is settled '||coalesce(r::text,''));
 first_receipt:=r;
 PERFORM pg_temp.expect(event_grant_at(t,a,'64000000-0000-4000-8000-000000000101'::uuid,'ambient-01',at1)=first_receipt,'event replay returns the first receipt');
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE actor_id=a)=1,'replay writes one row');

 -- 2. Over many rolls the payout is exactly 造化果 ×5 for every non-none tier, nothing else.
 FOR i IN 1..20 LOOP
   r:=event_grant_at(t,a,gen_random_uuid(),'ambient-0'||(1+i%6),at1);
   IF r->>'status'='granted' THEN granted:=granted+1;
     PERFORM pg_temp.expect((r->>'creation')::int=5,'granted tier pays 5 creation');
     PERFORM pg_temp.expect(r->>'tier' IN ('initial','resonance','manifest','descent'),'granted tier is one of the four');
   ELSIF r->>'status'='none' THEN none_count:=none_count+1;
     PERFORM pg_temp.expect((r->>'creation')::int=0,'none tier pays nothing');
   ELSE
     -- The approved three-interaction day cap; a refusal never pays.
     PERFORM pg_temp.expect(r->>'status'='daily_limit','only the approved refusal is left '||coalesce(r::text,''));
     PERFORM pg_temp.expect(r->'creation' IS NULL,'a refusal carries no payout');
   END IF;
 END LOOP;
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE actor_id=a)=granted+none_count+1,'one row per settled roll');
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE actor_id=a)<=3,'the day cap bounds settled rolls');

 -- 3. The payout is visible in the shop balance and touches nothing else.
 balance_after:=(fruit_shop_balance_at(a,at1)->>'zaohuaguo')::int;
 PERFORM pg_temp.expect(balance_after=balance_before+5*(SELECT count(*) FROM event_grants WHERE actor_id=a AND creation=5),'balance grew by 5 per granted event');
 PERFORM pg_temp.expect((SELECT coalesce(sum(marks),0) FROM law_seat_day WHERE team_id=t)=marks_before,'marks untouched');
 PERFORM pg_temp.expect((SELECT effective_progress FROM week_runs WHERE team_id=t)=progress_before,'no barrier progress from events');
 PERFORM pg_temp.expect((SELECT count(*) FROM hit_log WHERE team_id=t)=0,'no strike recorded by events');

 -- 4. An aborted grant leaves neither row nor fruit.
 BEGIN
   PERFORM event_grant_at(t,a,'64000000-0000-4000-8000-000000000199'::uuid,'ambient-02',at1);
   RAISE EXCEPTION 'ROLLBACK_ME';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM pg_temp.expect((SELECT count(*) FROM event_grants WHERE request_id='64000000-0000-4000-8000-000000000199')=0,'aborted grant wrote nothing');
 PERFORM pg_temp.expect((fruit_shop_balance_at(a,at1)->>'zaohuaguo')::int=balance_after,'aborted grant paid nothing');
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
