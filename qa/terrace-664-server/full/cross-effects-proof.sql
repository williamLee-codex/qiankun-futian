\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $missing$
BEGIN
 IF to_regprocedure('terrace_tap_qa.cross_damage_amount(integer,numeric)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_CROSS_EFFECTS_MISSING'; END IF;
END $missing$;
-- In this fixture nature definitely yields initial tier. The original event
-- transaction and the normal catalogue guards still decide whether HP changes.
CREATE OR REPLACE FUNCTION farm_v2_terrace.event_tier_for_ticket(p_ticket integer,p_wheel boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT 'initial'::text $$;
CREATE OR REPLACE FUNCTION terrace_tap_qa.cross_damage_roll() RETURNS numeric
LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT 0::numeric $$;
CREATE FUNCTION terrace_tap_qa.fail_spell_after_hit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.fail_cross',true)='yes' THEN RAISE EXCEPTION 'EXPECTED_CROSS_ROLLBACK'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER test_cross_after_hit BEFORE INSERT ON terrace_tap_qa.spell_damage_receipt FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.fail_spell_after_hit();
DO $test$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); chest uuid:=gen_random_uuid();
 rock_id uuid:=gen_random_uuid(); quake_id uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid(); E uuid:=gen_random_uuid();
 r jsonb; after_receipt jsonb; q_count bigint; total_before bigint; k record; w date:='2027-01-25'; at1 timestamptz:='2027-01-25 08:01+08'; at2 timestamptz:='2027-01-26 05:01+08';
BEGIN
 IF terrace_tap_qa.cross_damage_amount(1,0)<>80 OR terrace_tap_qa.cross_damage_amount(1,1)<>120
 OR terrace_tap_qa.cross_damage_amount(2,0)<>160 OR terrace_tap_qa.cross_damage_amount(2,1)<>240
 THEN RAISE EXCEPTION 'EFFECT_DAMAGE_RANGES'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{}','{}');
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,CASE WHEN l.layer=1 AND s=7 THEN 'rock' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-CASE WHEN l.layer=1 THEN 2 ELSE 0 END) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' THEN RAISE EXCEPTION 'JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'ARM'; END IF;

 PERFORM terrace_chest.award_seeded(a,chest,'rank',1::smallint,'F',0,7000,0,2);
 PERFORM terrace_chest.award_seeded(a,chest,'rank',2::smallint,'L',0,5000,0,2);
 PERFORM terrace_chest.award_seeded(a,chest,'rank',3::smallint,'L',0,5000,0,2);
 PERFORM terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'F',1);
 PERFORM terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'L',2);
 SELECT count(*) INTO q_count FROM terrace_chest.awards WHERE owner_id=a;
 IF EXISTS(SELECT FROM terrace_spirit_qa.frontier(t,w,1) WHERE slot IN (7,8)) THEN RAISE EXCEPTION 'FIXTURE_FRONTIER'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,rock_id,t,w,'T04',1,8,at1);
 IF r->>'status'<>'invalid_target' OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t04')<>1
 THEN RAISE EXCEPTION 'WRONG_ROCK_DEBIT:%',r; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,rock_id,t,w,'T04',1,7,at1);
 IF r->>'status'<>'ok' OR r->>'team_points'<>'400' OR r->>'personal_points'<>'0'
 OR (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1 AND slot=7)<>0
 OR NOT EXISTS(SELECT FROM terrace_spirit_qa.frontier(t,w,1) WHERE slot=8)
 OR farm_v2_terrace.tian_gong_approved_use_at(a,rock_id,t,w,'T04',1,7,at1) IS DISTINCT FROM r
 OR (SELECT count(*) FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=a AND id='T04')<>1
 THEN RAISE EXCEPTION 'CROSS_ROCK:%',r; END IF;

 SELECT sum(hp) INTO total_before FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1;
 BEGIN
  PERFORM set_config('terrace_tap.fail_cross','yes',true);
  PERFORM farm_v2_terrace.tian_gong_approved_use_at(a,quake_id,t,w,'T06',1,NULL,at1);
  RAISE EXCEPTION 'CROSS_FAILPOINT_MISSING';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EXPECTED_CROSS_ROLLBACK' THEN RAISE; END IF; END;
 IF (SELECT sum(hp) FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1)<>total_before
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06') IS DISTINCT FROM 2
 OR EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=a AND request_id=quake_id)
 THEN RAISE EXCEPTION 'CROSS_FAILED_PARTIAL_DEBIT'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,quake_id,t,w,'T06',1,NULL,at1);
 IF r->>'status'<>'ok' OR r->>'team_points'<>'240' OR r->>'personal_points'<>'0' OR jsonb_array_length(r->'targets')<>3
 OR (SELECT count(DISTINCT (v->>'slot')::int) FROM jsonb_array_elements(r->'targets') v)<>3
 OR farm_v2_terrace.tian_gong_approved_use_at(a,quake_id,t,w,'T06',1,NULL,at1) IS DISTINCT FROM r
 THEN RAISE EXCEPTION 'CROSS_QUAKE:%',r; END IF;

 r:=farm_v2_terrace.event_apply_at(t,a,event_id,'ambient-01','manual',at1);
 IF r->>'status'<>'pending' OR r ? 'obstacle_effect' THEN RAISE EXCEPTION 'UNMAPPED_EVENT:%',r; END IF;
 -- Fixture only: no real event name/tier-to-effect assignment is installed.
 INSERT INTO terrace_tap_qa.event_damage_mapping VALUES('ambient-02','initial','chip_2'),('ambient-03','initial','clear_3');
 r:=farm_v2_terrace.event_apply_at(t,a,E,'ambient-02','manual',at1);
 IF r->'obstacle_effect'->>'effect' IS DISTINCT FROM 'chip_2' OR (r->'obstacle_effect'->>'team_points')::int NOT BETWEEN 40 AND 120
 OR r->'obstacle_effect'->>'personal_points'<>'0'
 OR farm_v2_terrace.event_apply_at(t,a,E,'ambient-02','manual',at1) IS DISTINCT FROM r
 THEN RAISE EXCEPTION 'CHIP_EVENT:%',r; END IF;
 r:=farm_v2_terrace.event_apply_at(t,a,gen_random_uuid(),'ambient-03','manual',at1);
 IF r->'obstacle_effect'->>'effect' IS DISTINCT FROM 'clear_3' OR jsonb_array_length(r->'obstacle_effect'->'targets')<>3
 OR EXISTS(SELECT FROM jsonb_array_elements(r->'obstacle_effect'->'targets') v WHERE (v->>'hp')::int<>0)
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>q_count
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=t AND (receipt->>'personal_points')::int<>0)
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND stamp_hits+assist_hits>0)
 THEN RAISE EXCEPTION 'EVENT_CLEARS_OR_REWARD_LEAK:%',r; END IF;
 INSERT INTO terrace_tap_qa.event_damage_mapping VALUES('ambient-04','initial','chip_1'),('ambient-05','initial','clear_1');
 r:=farm_v2_terrace.event_apply_at(t,a,gen_random_uuid(),'ambient-04','manual',at2);
 IF r->'obstacle_effect'->>'effect' IS DISTINCT FROM 'chip_1'
 OR jsonb_array_length(r->'obstacle_effect'->'targets') IS DISTINCT FROM 1
 OR (r->'obstacle_effect'->'targets'->0->>'requested')::int IS DISTINCT FROM 80
 THEN RAISE EXCEPTION 'EVENT_CHIP_ONE:%',r; END IF;
 r:=farm_v2_terrace.event_apply_at(t,a,gen_random_uuid(),'ambient-05','manual',at2);
 IF r->'obstacle_effect'->>'effect' IS DISTINCT FROM 'clear_1'
 OR jsonb_array_length(r->'obstacle_effect'->'targets') IS DISTINCT FROM 1
 OR (r->'obstacle_effect'->'targets'->0->>'hp')::int IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'EVENT_CLEAR_ONE:%',r; END IF;
 FOR k IN SELECT slot,hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1 AND hp>0 ORDER BY slot OFFSET 2 LOOP
  PERFORM terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,k.slot,'event',k.hp,0,at2);
 END LOOP;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T06',1,NULL,at2);
 IF r->>'status' IS DISTINCT FROM 'ok' OR jsonb_array_length(r->'targets') IS DISTINCT FROM 2
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06') IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'QUAKE_WITH_TWO_LEFT:%',r; END IF;
 RAISE NOTICE 'PASS cross rock 400, quake independent 3 targets, natural chip 160–240 / clear3, real frontier unlock, no personal score/chests/seat count, replay, unmapped natural outcomes unchanged';
END $test$;
ROLLBACK;
