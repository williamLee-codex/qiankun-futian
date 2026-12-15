SET search_path=farm_v2_terrace,public;
DO $$
DECLARE t uuid:='41000000-0000-4000-8000-000000000049'; a uuid:='51000000-0000-4000-8000-000000000049';
 w date:='2026-12-14'; now_at timestamptz:='2026-12-16 05:00+08';
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,r.layer,n,'soil' FROM layer_rules r CROSS JOIN LATERAL generate_series(1,r.hits) n;
 PERFORM seal_layout(t,w);
 PERFORM law_join_at(t,a,now_at);
 PERFORM law_swap_at(t,7,1,a,NULL,now_at);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(t,w,12,now_at);
 INSERT INTO base_fruit_grants VALUES(t,w,12,a,99,10,0);
 IF tian_gong_redeem_at(a,gen_random_uuid(),'T01',2,w,now_at)->>'status'<>'ok' THEN RAISE EXCEPTION 'missing race stock'; END IF;
END $$;
CREATE FUNCTION pg_temp.abort_test_effect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.activation_id='61000000-0000-4000-8000-000000000040' THEN RAISE EXCEPTION 'forced after debit'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER abort_test_effect BEFORE INSERT ON tian_mark_effects FOR EACH ROW EXECUTE FUNCTION pg_temp.abort_test_effect();
DO $$
DECLARE t uuid:='41000000-0000-4000-8000-000000000049'; a uuid:='51000000-0000-4000-8000-000000000049';
 k uuid:='61000000-0000-4000-8000-000000000040';
BEGIN
 BEGIN
  PERFORM tian_mark_activate_at(a,k,t,'T01','2026-12-14','2026-12-16 05:00+08');
  RAISE EXCEPTION 'failed to force rollback';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forced after debit' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM tian_gong_usage WHERE request_id=k) OR EXISTS(SELECT 1 FROM tian_mark_effects WHERE activation_id=k)
 THEN RAISE EXCEPTION 'partial activation write survived'; END IF;
END $$;
DROP TRIGGER abort_test_effect ON tian_mark_effects;
