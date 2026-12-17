SET search_path=farm_v2_terrace,public;
DO $$
DECLARE w date:='2026-12-14'; t timestamptz:='2026-12-14 08:00+08';
 team uuid:='42000000-0000-4000-8000-000000000091'; a uuid:='52000000-0000-4000-8000-000000000091';
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed) VALUES(team,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true);
 INSERT INTO members(team_id,week_key,actor_id,joined_at) VALUES(team,w,a,t);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(team,w,12,t); INSERT INTO base_fruit_grants VALUES(team,w,12,a,100,40,0);
 IF tian_gong_redeem_at(a,gen_random_uuid(),'T11',2,w,t)->>'status'<>'ok' OR tian_gong_redeem_at(a,gen_random_uuid(),'T12',1,w,t)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'race fixture shopping'; END IF;
END $$;
