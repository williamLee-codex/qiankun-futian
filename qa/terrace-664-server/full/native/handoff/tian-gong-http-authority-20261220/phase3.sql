-- Phase 3: 自動開荒正式權益、玩家啟停與 1/6 事件分布。
SET search_path=farm_v2_terrace,public;
BEGIN;
CREATE FUNCTION pg_temp.expect(p_ok boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'PHASE3_PROOF_FAILED: %',p_label; END IF; END $$;

DO $auto$
DECLARE
 t uuid:='66000000-0000-4000-8000-000000000001'; a uuid:='66000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08'; at2 timestamptz:='2026-12-15 09:00+08';
 r jsonb; st jsonb; first_run jsonb;
BEGIN
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{"owned":[]}','{}') ON CONFLICT DO NOTHING;
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) VALUES(t,w,1,1,'soil');
 PERFORM law_join_at(t,a,at1);

 -- 1. No entitlement: the status says so and the transaction refuses.
 st:=auto_hunt_status_at(a,t,w,at1);
 PERFORM pg_temp.expect((st->>'entitled')::boolean=false,'entitled starts false');
 PERFORM pg_temp.expect(auto_hit_run_at(t,a,w,'[{"layer":1,"slot":1}]'::jsonb,at1)->>'status'='not_entitled','no entitlement refuses');

 -- 2. The player switch cannot self-entitle: the schema refuses the row.
 BEGIN
   PERFORM auto_hunt_set_opt_in_at(a,t,w,true,at1);
   RAISE EXCEPTION 'SELF_ENTITLED';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
          WHEN raise_exception THEN RAISE EXCEPTION 'PHASE3_PROOF_FAILED: switch granted the right';
 END;
 PERFORM pg_temp.expect((SELECT count(*) FROM auto_hit_opt_in WHERE team_id=t AND actor_id=a)=0,'no switch row without entitlement');

 -- 3. Existing rights grant the entitlement; then the player switch is the gate.
 INSERT INTO auto_hit_entitlement(actor_id,granted_at) VALUES(a,at1)
 ON CONFLICT(actor_id) DO NOTHING;
 PERFORM pg_temp.expect((auto_hunt_status_at(a,t,w,at1)->>'entitled')::boolean=true,'entitlement from existing rights');
 PERFORM pg_temp.expect(auto_hit_run_at(t,a,w,'[{"layer":1,"slot":1}]'::jsonb,at1)->>'status'='not_enabled','entitled but not switched on');
 r:=auto_hunt_set_opt_in_at(a,t,w,true,at1);
 PERFORM pg_temp.expect(r->>'status'='ok' AND (r->>'enabled')::boolean=true,'switch on answers the status');
 first_run:=auto_hit_run_at(t,a,w,'[{"layer":1,"slot":1}]'::jsonb,at1);
 PERFORM pg_temp.expect(first_run->>'status'='ok','enabled path runs');

 -- 4. Switching off closes the run again, and the switch is idempotent.
 PERFORM auto_hunt_set_opt_in_at(a,t,w,false,at1);
 PERFORM pg_temp.expect(auto_hit_run_at(t,a,w,'[{"layer":1,"slot":1}]'::jsonb,at1)=first_run,'a second run replays the first receipt');
 PERFORM pg_temp.expect(auto_hit_run_at(t,a,w,'[{"layer":1,"slot":1}]'::jsonb,at2)->>'status'<>'ok','switch off refuses the next day');
 PERFORM pg_temp.expect((SELECT count(*) FROM auto_hit_runs WHERE team_id=t AND actor_id=a
   AND day_key='2026-12-15')=0,'no run recorded while switched off');
 PERFORM auto_hunt_set_opt_in_at(a,t,w,false,at1);
 PERFORM pg_temp.expect((SELECT count(*) FROM auto_hit_opt_in WHERE team_id=t AND actor_id=a)=1,'one switch row');
 PERFORM pg_temp.expect(auto_hunt_set_opt_in_at('66000000-0000-4000-8000-0000000000ff'::uuid,t,w,true,at1)->>'status'='membership_required','non-member refused');
END $auto$;

DO $dist$
DECLARE
 t uuid:='67000000-0000-4000-8000-000000000001'; a uuid:='67000000-0000-4000-8000-000000000002';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08';
 i int; r jsonb; counts int[]:='{0,0,0,0,0,0}'::int[]; idx int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) VALUES(t,w,1,1,'soil');
 PERFORM law_join_at(t,a,at1);
 -- The tier is fixed so only the 1/6 index draw is under test.
 FOR i IN 1..600 LOOP
   r:=event_grant_at(t,a,gen_random_uuid(),'ambient-01',at1,'initial',NULL);
   idx:=(r->>'idx')::int;
   PERFORM pg_temp.expect(idx BETWEEN 1 AND 6,'index inside 1..6');
   counts[idx]:=counts[idx]+1;
 END LOOP;
 PERFORM pg_temp.expect((SELECT count(DISTINCT g.idx) FROM event_grants g WHERE g.source_actor=a)=6,'all six events appear');
 PERFORM pg_temp.expect((SELECT min(v) FROM unnest(counts) v)>=60 AND (SELECT max(v) FROM unnest(counts) v)<=140,'each of the six lands near 1/6 of 600');
END $dist$;
COMMIT;
SELECT 'TERRACE_PHASE3_CONTRACT_OK' AS result;
