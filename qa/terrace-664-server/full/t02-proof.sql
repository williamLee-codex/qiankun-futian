
\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $guard$
BEGIN
END $guard$;
CREATE TABLE terrace_tap_qa.effect_checks(k text PRIMARY KEY,n int NOT NULL DEFAULT 0);
CREATE OR REPLACE FUNCTION terrace_tap_qa.damage_effect_draw(p_kind text) RETURNS numeric
 LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 INSERT INTO terrace_tap_qa.effect_checks(k,n) VALUES(p_kind,1)
 ON CONFLICT(k) DO UPDATE SET n=terrace_tap_qa.effect_checks.n+1;
 RETURN current_setting('terrace_tap.draw_'||lower(p_kind),true)::numeric;
END $$;
DO $proof$
DECLARE a uuid:='01150000-0000-4000-8000-000000000003'; t uuid:=gen_random_uuid(); ca uuid:=gen_random_uuid(); wa uuid:=gen_random_uuid();
 act uuid:=gen_random_uuid(); act2 uuid:=gen_random_uuid(); chest uuid:=gen_random_uuid(); chest2 uuid:=gen_random_uuid();
 w date:='2027-01-18'; at1 timestamptz:='2027-01-18 08:01+08'; request uuid:=gen_random_uuid(); r jsonb; v int; mark_gain int; hit_chest_count int; next_at timestamptz:='2027-01-19 05:01+08'; t05_chest uuid:=gen_random_uuid(); t05_act uuid:=gen_random_uuid();
BEGIN
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(ca,a);
 INSERT INTO core.wallets VALUES(wa,ca);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',false FROM generate_series(1,6) i;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,CASE WHEN l.layer=1 AND s<=3 THEN 'rock' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-CASE WHEN l.layer=1 THEN 6 ELSE 0 END) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,at1)->>'status'<>'ok' THEN RAISE EXCEPTION 'JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
   FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,at1);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 PERFORM terrace_chest.award_seeded(a,chest,'rank',1::smallint,'L',0,5000,0,0);
 IF terrace_tap_qa.open_into_farm(a,chest,'L',1)->'totals'->>'T02' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'T02_CHEST'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,act,t,w,'T02',NULL,NULL,at1);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'ACTIVATE_T02:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t02','0.4999',true);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,10,'manual',at1);
 IF r->>'status' IS DISTINCT FROM 'not_adjacent'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act) IS DISTINCT FROM 3::smallint
 OR EXISTS(SELECT FROM terrace_tap_qa.effect_checks) THEN RAISE EXCEPTION 'T02_INVALID_SPENT:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,request,1,1,'manual',at1);
 v:=(r->>'rolled_base')::int; mark_gain:=(r->>'marks')::int;
 IF r->>'status' IS DISTINCT FROM 'ok' OR (r->>'dealt')::int IS DISTINCT FROM 2*v OR (r->>'personal_points')::int IS DISTINCT FROM v
 OR (r->>'team_points')::int IS DISTINCT FROM 2*v OR (r->'extra_strike'->>'effective')::int IS DISTINCT FROM v
 OR NOT coalesce(mark_gain BETWEEN 1 AND 5,false) OR r->>'stamp_remaining' IS DISTINCT FROM '2'
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a AND source_kind='tap')<>1
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act) IS DISTINCT FROM 2::smallint
 THEN RAISE EXCEPTION 'T02_HIT:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t02','0.50',true);
 IF terrace_tap_qa.perform_authoritative_power(t,w,a,request,1,1,'manual',at1) IS DISTINCT FROM r
 OR (SELECT n FROM terrace_tap_qa.effect_checks WHERE k='T02')<>1 THEN RAISE EXCEPTION 'T02_REPLAY'; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,NULL,'auto',at1);
 v:=(r->>'rolled_base')::int;
 IF r->>'status' IS DISTINCT FROM 'ok' OR (r->>'dealt')::int IS DISTINCT FROM v OR r->'extra_strike'->>'proc' IS DISTINCT FROM 'false'
 OR r->>'stamp_remaining' IS DISTINCT FROM '1' OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>1
 THEN RAISE EXCEPTION 'T02_AUTO_MISS:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t02','0.1',true);
 r:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,1,'event',305,0,at1);
 IF r->>'hp' IS DISTINCT FROM '35' THEN RAISE EXCEPTION 'T02_PREPARE_OVERFLOW:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,1,'manual',at1);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'dealt' IS DISTINCT FROM '35' OR r->'extra_strike'->>'effective' IS DISTINCT FROM '5'
 OR r->>'personal_points' IS DISTINCT FROM '30' OR r->>'stamp_remaining' IS DISTINCT FROM '0'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>0
 OR (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1 AND slot=4)<>120
 THEN RAISE EXCEPTION 'T02_OVERFLOW:%',r; END IF;
 PERFORM terrace_chest.award_seeded(a,chest2,'rank',1::smallint,'L',0,5000,0,0);
 IF terrace_tap_qa.open_into_farm(a,chest2,'L',1)->'totals'->>'T02' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'T02_CHEST2'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,act2,t,w,'T02',NULL,NULL,at1);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'ACTIVATE_T02_SECOND:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,4,'manual',at1);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'kind' IS DISTINCT FROM 'assist' OR r->>'marks' IS DISTINCT FROM '0'
 OR r->>'personal_points' IS DISTINCT FROM '0' OR (r->>'dealt')::int IS DISTINCT FROM (r->>'rolled_base')::int
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act2)<>3
 OR (SELECT n FROM terrace_tap_qa.effect_checks WHERE k='T02')<>3
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a AND source_kind='tap')<>4
 THEN RAISE EXCEPTION 'T02_ASSIST:%',r; END IF;
 PERFORM terrace_chest.award_seeded(a,t05_chest,'rank',1::smallint,'L',0,5000,0,1);
 IF terrace_tap_qa.open_into_farm(a,t05_chest,'L',1)->'totals'->>'T05' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'T05_CHEST'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,t05_act,t,w,'T05',NULL,NULL,next_at);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'T05_ACT:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t05','0.01',true);
 SELECT count(*) INTO hit_chest_count FROM terrace_chest.awards WHERE owner_id=a AND source_kind='tap';
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,3,'manual',next_at);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'dealt' IS DISTINCT FROM '90'
 OR r->'amplification'->>'extra_effective' IS DISTINCT FROM '30' OR r->'extra_strike'->>'effective' IS DISTINCT FROM '30'
 OR r->>'personal_points' IS DISTINCT FROM '30' OR r->>'stamp_remaining' IS DISTINCT FROM '2'
 OR (SELECT n FROM terrace_tap_qa.effect_checks WHERE k='T05') IS DISTINCT FROM 1
 OR (SELECT n FROM terrace_tap_qa.effect_checks WHERE k='T02') IS DISTINCT FROM 4
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=t05_act) IS DISTINCT FROM 2::smallint
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a AND source_kind='tap') IS DISTINCT FROM (hit_chest_count+1)::bigint
 THEN RAISE EXCEPTION 'T02_DOES_NOT_COPY_T05:%',r; END IF;
 RAISE NOTICE 'PASS T02: legal mark only, manual/auto, strict 50%%, replay, invalid rollback, overflow, assist untouched, T05 charged once and not cloned, one chest per tap';
END $proof$;
ROLLBACK;
