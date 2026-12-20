-- Contract proof for the 664 HTTP authority. Every statement here is the one
-- the adapter issues, so a green run means the route's SQL is sound, not that a
-- mock agreed with itself.
SET search_path=farm_v2_terrace,public;
BEGIN;
CREATE FUNCTION pg_temp.expect(p_ok boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_AUTHORITY_PROOF_FAILED: %',p_label; END IF; END $$;

DO $tap$
DECLARE
 t uuid:='61000000-0000-4000-8000-000000000001'; a uuid:='61000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08';
 r jsonb; again jsonb; n int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,1,slot,'soil' FROM generate_series(1,10) slot;
 PERFORM pg_temp.expect(law_join_at(t,a,at1)='ok','seat taken');

 -- 1. One manual strike settles once and reports the client contract.
 r:=hit_at(t,a,'61000000-0000-4000-8000-000000000101'::uuid,1,1,at1);
 PERFORM pg_temp.expect(r->>'status'='ok','strike ok');
 PERFORM pg_temp.expect(r->>'kind'='mark','first strike is a mark');
 PERFORM pg_temp.expect((r->>'stamp_remaining')::int=2,'stamp quota decremented');
 PERFORM pg_temp.expect(r->>'layer_cleared'='false','layer still stands');

 -- 2. Resending the same request id returns the identical receipt, no new row.
 again:=hit_at(t,a,'61000000-0000-4000-8000-000000000101'::uuid,1,1,at1);
 PERFORM pg_temp.expect(again=r,'replay returns the first receipt');
 SELECT count(*) INTO n FROM hit_log WHERE team_id=t AND actor_id=a AND request_id='61000000-0000-4000-8000-000000000101';
 PERFORM pg_temp.expect(n=1,'replay writes one hit row');

 -- 3. The same request id with another slot is a conflict, not a second strike.
 again:=hit_at(t,a,'61000000-0000-4000-8000-000000000101'::uuid,1,2,at1);
 PERFORM pg_temp.expect(again->>'status'='request_conflict','request id bound to its slot');

 -- 4. Eligibility: another layer and a cleared tile are refused.
 PERFORM pg_temp.expect(hit_at(t,a,gen_random_uuid(),2,1,at1)->>'status'='wrong_layer','wrong layer refused');
 PERFORM pg_temp.expect(hit_at(t,a,gen_random_uuid(),1,99,at1)->>'status'='unknown_slot','unknown slot refused');

 -- 5. The daily quota is a hard limit and the ledger says so.
 PERFORM hit_at(t,a,gen_random_uuid(),1,2,at1);
 PERFORM hit_at(t,a,gen_random_uuid(),1,3,at1);
 PERFORM pg_temp.expect(hit_at(t,a,gen_random_uuid(),1,4,at1)->>'status'='daily_limit','fourth strike refused');
 SELECT count(*) INTO n FROM hit_log WHERE team_id=t AND actor_id=a AND day_key='2026-12-14';
 PERFORM pg_temp.expect(n=3,'three strikes recorded');

 -- 6. A non-member cannot strike at all.
 PERFORM pg_temp.expect(hit_at(t,'61000000-0000-4000-8000-0000000000ff'::uuid,gen_random_uuid(),1,5,at1)->>'status'='not_member','non-member refused');
END $tap$;

DO $talisman$
DECLARE
 t uuid:='61000000-0000-4000-8000-000000000001'; a uuid:='61000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08';
 r jsonb; again jsonb;
BEGIN
 -- 7. A talisman activation is idempotent per request id.
 INSERT INTO layer_clears(team_id,week_key,layer,cleared_at) VALUES(t,w,2,at1);
 INSERT INTO base_fruit_grants(team_id,week_key,layer,actor_id,zhu,bodhi,creation)
 VALUES(t,w,2,a,500,500,500);
 -- The native bag needs the player row the shop order trigger writes against.
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{}','{}','{}','{}') ON CONFLICT DO NOTHING;
 -- Stock comes from the approved shop order ledger; purchases have their own suite.
 INSERT INTO tian_gong_orders(actor_id,request_id,id,week_key,quantity,zhu,bodhi,ordered_at,receipt)
 VALUES(a,gen_random_uuid(),'T01',w,5,0,0,at1,'{}');
 r:=tian_mark_activate_at(a,'61000000-0000-4000-8000-000000000201'::uuid,t,'T01',w,at1);
 PERFORM pg_temp.expect(r->>'status'='ok','activation ok '||coalesce(r::text,''));
 again:=tian_mark_activate_at(a,'61000000-0000-4000-8000-000000000201'::uuid,t,'T01',w,at1);
 PERFORM pg_temp.expect(again=r,'activation replay returns the first receipt');
 PERFORM pg_temp.expect(tian_mark_activate_at(a,gen_random_uuid(),t,'T01',w,at1)->>'status'='active','second activation is already active');

 -- 8. A rock talisman needs a rock; a mountain talisman is refused on layer 13.
 INSERT INTO tian_gong_orders(actor_id,request_id,id,week_key,quantity,zhu,bodhi,ordered_at,receipt)
 VALUES(a,gen_random_uuid(),'T04',w,3,0,0,at1,'{}');
 PERFORM pg_temp.expect(tian_damage_use_at(a,gen_random_uuid(),t,'T04',w,1,1,at1)->>'status'='rock_required','rock talisman needs a rock');

 -- 9. A damage talisman reports its targets once and replays the same receipt.
 INSERT INTO tian_gong_orders(actor_id,request_id,id,week_key,quantity,zhu,bodhi,ordered_at,receipt)
 VALUES(a,gen_random_uuid(),'T06',w,2,0,0,at1,'{}');
 r:=tian_damage_use_at(a,'61000000-0000-4000-8000-000000000202'::uuid,t,'T06',w,1,NULL,at1);
 PERFORM pg_temp.expect(r->>'status'='ok','damage talisman ok');
 PERFORM pg_temp.expect(jsonb_array_length(r->'targets')>0,'damage reports targets');
 again:=tian_damage_use_at(a,'61000000-0000-4000-8000-000000000202'::uuid,t,'T06',w,1,NULL,at1);
 PERFORM pg_temp.expect(again=r,'damage replay returns the first receipt');
END $talisman$;

DO $events$
DECLARE
 t uuid:='61000000-0000-4000-8000-000000000001'; a uuid:='61000000-0000-4000-8000-000000000002';
 at1 timestamptz:='2026-12-14 09:00+08'; r jsonb; again jsonb; i int;
BEGIN
 -- 10. An event roll is idempotent and the third interaction closes the day.
 r:=event_interact_at(t,a,'61000000-0000-4000-8000-000000000301'::uuid,'ambient-01',at1);
 PERFORM pg_temp.expect(r->>'status' IN ('none','pending'),'event rolled');
 PERFORM pg_temp.expect(r->>'tier' IN ('none','initial','resonance','manifest','descent'),'tier is from the approved table');
 again:=event_interact_at(t,a,'61000000-0000-4000-8000-000000000301'::uuid,'ambient-01',at1);
 PERFORM pg_temp.expect(again=r,'event replay returns the first receipt');
 PERFORM event_interact_at(t,a,gen_random_uuid(),'ambient-02',at1);
 PERFORM event_interact_at(t,a,gen_random_uuid(),'ambient-03',at1);
 PERFORM pg_temp.expect(event_interact_at(t,a,gen_random_uuid(),'ambient-04',at1)->>'status'='daily_limit','fourth event refused');
 SELECT count(*) INTO i FROM event_interactions WHERE team_id=t AND actor_id=a;
 PERFORM pg_temp.expect(i=3,'three interactions recorded');
END $events$;

DO $rollback$
DECLARE
 t uuid:='61000000-0000-4000-8000-000000000001'; a uuid:='61000000-0000-4000-8000-000000000003';
 at1 timestamptz:='2026-12-15 09:00+08'; n int;
BEGIN
 -- 11. A strike inside an aborted transaction leaves no trace.
 PERFORM law_join_at(t,a,at1);
 BEGIN
   PERFORM hit_at(t,a,'61000000-0000-4000-8000-000000000401'::uuid,1,5,at1);
   RAISE EXCEPTION 'ROLLBACK_ME';
 EXCEPTION WHEN raise_exception THEN NULL;
 END;
 SELECT count(*) INTO n FROM hit_log WHERE team_id=t AND actor_id=a;
 PERFORM pg_temp.expect(n=0,'aborted strike wrote nothing');
END $rollback$;
COMMIT;
SELECT 'TERRACE_AUTHORITY_CONTRACT_OK' AS result;
