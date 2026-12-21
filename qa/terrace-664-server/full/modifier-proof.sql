
\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable';
BEGIN;
DO $guard$
BEGIN
 IF to_regprocedure('terrace_tap_qa.damage_effect_procs(text,numeric)') IS NULL THEN RAISE EXCEPTION 'TERRACE_MODIFIER_MISSING'; END IF;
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
DECLARE a uuid:='01150000-0000-4000-8000-000000000001'; t uuid:=gen_random_uuid();
 ca uuid:='02150000-0000-4000-8000-000000000001'; wa uuid:='03150000-0000-4000-8000-000000000001';
 req1 uuid:=gen_random_uuid(); req2 uuid:=gen_random_uuid(); req3 uuid:=gen_random_uuid();
 act uuid:=gen_random_uuid(); chest uuid:=gen_random_uuid(); w date:='2027-01-18';
 at1 timestamptz:='2027-01-18 08:01+08'; at2 timestamptz:='2027-01-19 05:01+08'; r jsonb; v int; room int;
BEGIN
 IF NOT terrace_tap_qa.damage_effect_procs('T05',.2999)
 OR terrace_tap_qa.damage_effect_procs('T05',.30)
 OR NOT terrace_tap_qa.damage_effect_procs('DING',.0999)
 OR terrace_tap_qa.damage_effect_procs('DING',.10) THEN RAISE EXCEPTION 'PROBABILITY_BOUNDARY'; END IF;

 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(ca,a);
 INSERT INTO core.wallets VALUES(wa,ca);
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount) VALUES(wa,'paid_crystal','credit',999);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{"owned":["尋星犬","辟邪狻猊"]}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',true FROM generate_series(1,6) i;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,CASE WHEN l.layer=1 AND s<=3 THEN 'rock' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-CASE WHEN l.layer=1 THEN 6 ELSE 0 END) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' THEN RAISE EXCEPTION 'JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
   FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'ARM'; END IF;
 PERFORM terrace_chest.award_seeded(a,chest,'rank',1::smallint,'L',0,5000,0,1);
 IF terrace_tap_qa.open_into_farm(a,chest,'L',1)->'totals'->>'T05'<>'1' THEN RAISE EXCEPTION 'T05_CHEST'; END IF;
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,act,t,w,'T05',NULL,NULL,at1);
 IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'ACTIVATE_T05:%',r; END IF;

 PERFORM set_config('terrace_tap.draw_t05','0.2999',true);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,10,'manual',at1);
 IF r->>'status'<>'not_adjacent'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>3
 OR EXISTS(SELECT FROM terrace_tap_qa.effect_checks) THEN RAISE EXCEPTION 'ILLEGAL_EFFECT_SPENT:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,req1,1,1,'manual',at1);
 v:=(r->>'rolled_base')::int;
 IF r->>'status'<>'ok' OR (r->>'dealt')::int<>2*v OR (r->>'personal_points')::int<>v
 OR (r->>'team_points')::int<>2*v OR r->'amplification'->>'t05'<>'true'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>2
 THEN RAISE EXCEPTION 'T05_DOUBLE:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t05','0.30',true);
 IF terrace_tap_qa.perform_authoritative_power(t,w,a,req1,1,1,'manual',at1) IS DISTINCT FROM r
 OR (SELECT n FROM terrace_tap_qa.effect_checks WHERE k='T05')<>1 THEN RAISE EXCEPTION 'EFFECT_REPLAY'; END IF;

 -- Stock placement helper inserted here from the pinned treasure schema.
 INSERT INTO farm_v2_terrace.treasure_ownership VALUES(a,'05',at1);
 IF farm_v2_terrace.set_treasure_at(a,gen_random_uuid(),1,'05',at1)->>'status'<>'ok' THEN RAISE EXCEPTION 'DING_FIXTURE'; END IF;
 r:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,2,'event',180,0,at1);
 IF r->>'hp'<>'220' THEN RAISE EXCEPTION 'SET_OVERFLOW_FIXTURE:%',r; END IF;
 PERFORM set_config('terrace_tap.draw_t05','0.2999',true);
 PERFORM set_config('terrace_tap.draw_ding','0.0999',true);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,req2,1,2,'manual',at1);
 IF r->>'status'<>'stacking_rule_pending'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>2
 OR EXISTS(SELECT FROM terrace_tap_qa.effect_checks WHERE k='DING')
 THEN RAISE EXCEPTION 'UNAPPROVED_STACK:%',r; END IF;

 PERFORM set_config('terrace_tap.damage_stack_experiment','three_x_test',true);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,req2,1,2,'manual',at1);
 v:=(r->>'rolled_base')::int;
 IF r->>'status'<>'ok' OR (r->>'dealt')::int<>least(220,3*v) OR (r->>'personal_points')::int<>v
 OR r->'amplification'->>'mode'<>'test_only' OR r->'amplification'->>'multiplier'<>'3'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>1
 THEN RAISE EXCEPTION 'STACK_QA:%',r; END IF;

 PERFORM set_config('terrace_tap.draw_t05','0.30',true);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,req3,1,3,'manual',at1);
 v:=(r->>'rolled_base')::int;
 IF r->>'status'<>'ok' OR (r->>'dealt')::int<>2*v OR (r->>'personal_points')::int<>v
 OR r->'amplification'->>'ding'<>'true' OR r->'amplification'->>'t05'<>'false'
 OR (SELECT remaining FROM farm_v2_terrace.tian_mark_effects WHERE activation_id=act)<>0
 THEN RAISE EXCEPTION 'MISSED_T05_STILL_ONE_USE:%',r; END IF;
 PERFORM set_config('terrace_tap.damage_stack_experiment','off',true);
 SELECT hp INTO room FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(t,w,1,1);
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,1,'manual',at2);
 v:=(r->>'rolled_base')::int;
 IF r->>'status'<>'ok' OR r->'amplification'->>'mode'<>'single_rule' OR r->'amplification'->>'ding'<>'true'
 OR r->'amplification'->>'t05'<>'false' OR (r->>'dealt')::int<>least(room,2*v)
 OR (r->>'personal_points')::int<>least(room,v)
 THEN RAISE EXCEPTION 'DING_ONLY:%',r; END IF;
 RAISE NOTICE 'PASS strict 30/10 probabilities; valid-use only; replay preserves first roll; QA-only additive 3x; no excess in personal score';
END $proof$;
ROLLBACK;

