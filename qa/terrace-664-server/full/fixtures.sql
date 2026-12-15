\set ON_ERROR_STOP on
CREATE TABLE terrace_tap_qa.race_draws(actor uuid PRIMARY KEY, n int NOT NULL);
CREATE OR REPLACE FUNCTION terrace_chest.record_effective_tap(p_owner uuid,p_tap uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 INSERT INTO terrace_tap_qa.race_draws VALUES(p_owner,1)
 ON CONFLICT(actor) DO UPDATE SET n=terrace_tap_qa.race_draws.n+1;
 RETURN terrace_chest.award_seeded(p_owner,p_tap,'tap',1::smallint,NULL,0,7000,0,0);
END $$;
DO $fixture$
DECLARE t uuid; a uuid; w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:00+08';
 q_te uuid:='4c380000-0000-4000-8000-000000000003'; q_ac uuid:='5c380000-0000-4000-8000-000000000006';
BEGIN
 FOR i IN 1..3 LOOP
  t:=('4c380000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
    SELECT t,w,r.layer,s,'soil' FROM farm_v2_terrace.layer_rules r CROSS JOIN LATERAL generate_series(1,r.hits) s;
  PERFORM farm_v2_terrace.seal_layout(t,w);
  PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
   FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
  FOR j IN 1..6 LOOP
   a:=('5c380000-0000-4000-8000-'||lpad(j::text,12,'0'))::uuid;
   IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' THEN RAISE EXCEPTION 'RACE_JOIN'; END IF;
   INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(a::text,'{}','{}','{}','{}','{}') ON CONFLICT DO NOTHING;
  END LOOP;
 END LOOP;
 -- Buzhou fixture starts with both versions explicitly complete. No claim that
 -- the final-layer transition of the new board was tested.
 UPDATE farm_v2_terrace.week_runs SET layer=13,effective_progress=735 WHERE team_id=q_te AND week_key=w;
 UPDATE farm_v2_terrace.obstacles SET damage=capacity WHERE team_id=q_te AND week_key=w;
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=q_te AND week_key=w;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(q_ac,at1);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(q_te,q_ac,true);
END $fixture$;
